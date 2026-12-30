"use strict";
// E3, case 15: ballot copying by a corrupted CA. Copy this file to scripts/ of each mode, then run in that mode folder:
//   npx hardhat run scripts/test_ballot_copy.js
// 15a: the CA re-randomises the victim's ciphertext and submits it under a fresh nullifier.
// 15b: the CA takes a colluding voter's valid proof and attaches a CID that points to a copy of the victim's ciphertext.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("hardhat");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const { groth16 } = require("snarkjs");
const root = path.resolve(__dirname, "..");
const MODE = path.basename(root).slice(-1);
const { hashCiphertext, hashElectionId } = require(MODE === "A"
  ? "../utils/voteAcceptance"
  : "../utils/ballot");
const {
  aggregateAcceptedBallots,
  assertPublishedTotals,
} = require("../utils/aggregation");
const COPIES = 3;

async function main() {
  const build = path.join(root, "circuits/build/VoteProofCombined");
  const vkey = JSON.parse(
    fs.readFileSync(path.join(build, "VoteProofCombined_vkey.json")),
  );
  const sym = fs.readFileSync(
    path.join(build, "VoteProofCombined.sym"),
    "utf8",
  );
  const depth = [...sym.matchAll(/,main\.pathElements\[(\d+)\]/g)].length;
  const bj = await buildBabyjub(),
    poseidon = await buildPoseidon(),
    { F, Base8, subOrder } = bj;
  const H = (v) => poseidon.F.toObject(poseidon(v));
  const mul = (p, k) => bj.mulPointEscalar(p, k),
    xy = (p) => p.map((v) => String(F.toObject(v)));
  const b32 = (n) => ethers.toBeHex(BigInt(n), 32);
  const rnd = () =>
    BigInt("0x" + crypto.randomBytes(40).toString("hex")) % subOrder;
  const sk = 4567n,
    PK = mul(Base8, sk),
    [PKx, PKy] = xy(PK);
  const eHash = hashElectionId(poseidon, "ELC2026");

  // Three registered voters. The victim (index 0) chooses candidate 0, the others choose candidate 1.
  const secrets = [11111n, 22222n, 33333n],
    votes = [
      [1n, 0n],
      [0n, 1n],
      [0n, 1n],
    ];
  let layer = new Map(
      secrets.map((s, i) => [i, H(xy(mul(Base8, s)).map(BigInt))]),
    ),
    empty = 0n;
  const paths = secrets.map(() => []);
  for (let d = 0; d < depth; d++) {
    secrets.forEach((_, i) =>
      paths[i].push(String(layer.get((i >> d) ^ 1) ?? empty)),
    );
    const next = new Map();
    for (const k of layer.keys())
      next.set(
        k >> 1,
        H([layer.get(k & ~1) ?? empty, layer.get(k | 1) ?? empty]),
      );
    layer = next;
    empty = H([empty, empty]);
  }
  const merkleRoot = layer.get(0);

  const store = new Map();
  const fetchBallot = async (cid) => {
    if (!store.has(cid)) throw new Error("CID unavailable");
    return store.get(cid);
  };
  const publish = (ct) => {
    const cid = "ipfs://" + crypto.randomUUID();
    store.set(cid, ct);
    return cid;
  };
  const pack = (C1, C2) => ({
    C1x: C1.map((p) => p[0]),
    C1y: C1.map((p) => p[1]),
    C2x: C2.map((p) => p[0]),
    C2y: C2.map((p) => p[1]),
  });
  async function ballotOf(i) {
    const r = [rnd(), rnd()];
    const ct = pack(
      r.map((k) => xy(mul(Base8, k))),
      r.map((k, j) => xy(bj.addPoint(mul(Base8, votes[i][j]), mul(PK, k)))),
    );
    const proof = await groth16.fullProve(
      {
        sk: String(secrets[i]),
        hash_pk: String(H(xy(mul(Base8, secrets[i])).map(BigInt))),
        root: String(merkleRoot),
        pathElements: paths[i],
        pathIndices: Array.from({ length: depth }, (_, d) =>
          String((i >> d) & 1),
        ),
        election_hash: String(eHash),
        PKx,
        PKy,
        m: votes[i].map(String),
        r: r.map(String),
        ...ct,
      },
      path.join(build, "VoteProofCombined_js/VoteProofCombined.wasm"),
      path.join(build, "VoteProofCombined.zkey"),
    );
    return {
      ...proof,
      ct,
      votePayload: {
        nullifier: b32(proof.publicSignals[0]),
        hashCipherAll: b32(proof.publicSignals[1]),
        cid: publish(ct),
      },
    };
  }
  const rerandomise = (ct) => {
    const s = [rnd(), rnd()],
      add = (x, y, q) => xy(bj.addPoint([F.e(x), F.e(y)], q));
    return pack(
      s.map((e, j) => add(ct.C1x[j], ct.C1y[j], mul(Base8, e))),
      s.map((e, j) => add(ct.C2x[j], ct.C2y[j], mul(PK, e))),
    );
  };
  const deploy = async (name, ...args) => {
    const c = await (await ethers.getContractFactory(name)).deploy(...args);
    await c.waitForDeployment();
    return c;
  };
  const proofArgs = (p) => {
    const { pA, pB, pC } = require("../utils/ballot").toSolidityProof(p.proof);
    return [pA, pB, pC, p.publicSignals];
  };

  async function election(variant) {
    const c =
      MODE === "A"
        ? await deploy("E_Voting")
        : await deploy(
            "E_Voting",
            (
              await deploy("PartialDecryptionVerifier")
            ).target,
            (
              await deploy("VoteProofCombinedVerifier")
            ).target,
          );
    const signers = await ethers.getSigners();
    const t =
      MODE === "C"
        ? Number(
            await (
              await ethers.getContractAt(
                "TallyVerifierOnChain",
                await c.tallyVerifier(),
              )
            ).circuitThreshold(),
          )
        : 2;
    const trustees = signers.slice(1, MODE === "C" ? 2 * t : 4);
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    await (
      await c.setElectionInfo("ELC2026", "Ballot copying", 0, now + 86400)
    ).wait();
    await (await c.setMerkleRoot(b32(merkleRoot))).wait();
    for (const name of ["A", "B"]) await (await c.addCandidate(name)).wait();
    await (await c.setElectionCryptoParams(eHash, PKx, PKy)).wait();
    await (
      await (MODE === "C"
        ? c.registerTrustees(
            trustees.map((s) => s.address),
            t,
          )
        : c.registerTrustees(trustees.map((s) => s.address)))
    ).wait();
    for (const s of trustees)
      await (await c.setTrusteePublicKey(s.address, PKx, PKy)).wait();
    await (await c.startElection()).wait();
    const approvers =
      MODE !== "C"
        ? []
        : await Promise.all(
            trustees.map((s) =>
              require("../utils/voteApproval").createTrusteeApprover(
                c,
                s,
                vkey,
                fetchBallot,
              ),
            ),
          );
    // Submission as the chain sees it. In Mode C, `sigs` are the approvals that the sender holds.
    const submit = (p, sigs) => {
      const { nullifier: n, hashCipherAll: h, cid } = p.votePayload;
      return MODE === "A"
        ? c.submitVote(n, h, cid)
        : MODE === "B"
        ? c.submitVoteWithProof(...proofArgs(p), n, h, cid)
        : c.submitVoteWithTrusteeSignatures(n, h, cid, sigs);
    };
    const attack = async (p) => {
      let sigs,
        refusals = 0,
        observed = "ACCEPTED",
        reason = "";
      if (MODE === "C") {
        // t-1 corrupted trustees sign. Every honest trustee is asked and must refuse.
        const { nullifier, hashCipherAll, cid } = p.votePayload;
        const digest = ethers.getBytes(
          await c.getVoteApprovalDigest(nullifier, hashCipherAll, cid),
        );
        sigs = await Promise.all(
          trustees.slice(0, t - 1).map((x) => x.signMessage(digest)),
        );
        for (const approve of approvers.slice(t - 1))
          await approve(p).then(
            () => assert.fail("honest trustee signed"),
            () => refusals++,
          );
      }
      try {
        await (await submit(p, sigs)).wait();
      } catch (e) {
        observed = "REJECTED";
        reason = (e.message.match(/reverted with reason string '([^']+)'/) ?? [
          ,
          e.message,
        ])[1];
      }
      return { observed, reason, refusals };
    };

    const honest = [];
    for (let i = 0; i < (variant === "15a" ? 3 : 2); i++) {
      const p = await ballotOf(i);
      honest.push(p);
      await (
        await submit(
          p,
          await Promise.all(approvers.slice(0, t).map((a) => a(p))),
        )
      ).wait();
    }
    const rows = [],
      victim = honest[0];
    if (variant === "15a")
      for (let k = 0; k < COPIES; k++) {
        const ct = rerandomise(victim.ct),
          n = rnd(),
          h = hashCiphertext(poseidon, ct, 2);
        rows.push(
          await attack({
            proof: victim.proof,
            publicSignals: [
              String(n),
              String(h),
              ...victim.publicSignals.slice(2),
            ],
            votePayload: {
              nullifier: b32(n),
              hashCipherAll: b32(h),
              cid: publish(ct),
            },
          }),
        );
      }
    else {
      // valid proof and nullifier of voter 2, CID of a copy of the victim's ciphertext
      const own = await ballotOf(2);
      rows.push(
        await attack({
          ...own,
          votePayload: {
            ...own.votePayload,
            cid: publish(rerandomise(victim.ct)),
          },
        }),
      );
    }
    const expected =
      MODE === "A" || (MODE === "B" && variant === "15b")
        ? "ACCEPTED"
        : "REJECTED";
    assert(
      rows.every((r) => r.observed === expected),
      JSON.stringify(rows),
    );

    // Honest decryption trustees recompute the total before they use their key shares.
    await ethers.provider.send("evm_setNextBlockTimestamp", [
      Number((await c.info()).endDate),
    ]);
    await (await c.endElection()).wait();
    let audit = "PASS",
      tally = null;
    try {
      const T = await aggregateAcceptedBallots(c, fetchBallot);
      const C1 = T.C1_total_x.map((x, j) => [x, T.C1_total_y[j]]),
        C2 = T.C2_total_x.map((x, j) => [x, T.C2_total_y[j]]);
      await assertPublishedTotals(c, C1, C2, fetchBallot);
      tally = C1.map((p, j) => {
        const d = mul(
            p.map((v) => F.e(v)),
            sk,
          ),
          M = xy(
            bj.addPoint(
              C2[j].map((v) => F.e(v)),
              [F.neg(d[0]), d[1]],
            ),
          );
        for (let m = 0; m <= 100; m++)
          if (xy(mul(Base8, BigInt(m))).join() === M.join()) return m;
      });
    } catch (e) {
      audit = "REFUSED: " + e.message;
    }
    const want =
      variant === "15a"
        ? MODE === "A"
          ? [1 + COPIES, 2]
          : [1, 2]
        : MODE === "C"
        ? [1, 1]
        : null;
    assert.deepEqual(tally, want);
    if (want === null) assert.match(audit, /CID hash mismatch/);
    console.log(
      JSON.stringify({
        case: variant,
        mode: MODE,
        depth,
        t: MODE === "C" ? t : undefined,
        rows,
        accepted: Number(await c.acceptedVoteCount()),
        trusteeAudit: audit,
        tally,
      }),
    );
    console.log(`PASS: case ${variant}, Mode ${MODE}, attack ${expected}`);
  }
  for (const variant of (process.env.CASES ?? "15a,15b").split(","))
    await election(variant);
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
