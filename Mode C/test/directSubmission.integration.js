"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("hardhat");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const { prove } = require("../utils/tally");
const { hashElectionId } = require("../utils/ballot");
const { createTrusteeApprover } = require("../utils/voteApproval");
const { encryptVote } = require("./vote_modules/ballot");
const {
  collectDirectApprovals,
  submitDirect,
} = require("../utils/directSubmission");

async function main() {
  const root = path.resolve(__dirname, "..");
  const bj = await buildBabyjub(),
    poseidon = await buildPoseidon(),
    { F } = bj;
  const point = (n) => bj.mulPointEscalar(bj.Base8, BigInt(n));
  const coords = (p) => p.map((v) => F.toObject(v).toString());
  const H = (x) => poseidon.F.toObject(poseidon(x));
  const [admin, ...accounts] = await ethers.getSigners();
  const threshold = Number(
    fs
      .readFileSync(path.join(root, "circuits/TallyValidity.circom"), "utf8")
      .match(/BatchTallyValidity\(\s*(\d+)/)[1],
  );
  const trustees = accounts.slice(0, threshold + 1),
    voter = accounts[threshold + 2],
    attacker = accounts[threshold + 3];
  const pver = await (
    await ethers.getContractFactory("PartialDecryptionVerifier")
  ).deploy();
  const vver = await (
    await ethers.getContractFactory("VoteProofCombinedVerifier")
  ).deploy();
  await pver.waitForDeployment();
  await vver.waitForDeployment();
  const c = await (
    await ethers.getContractFactory("E_Voting")
  ).deploy(pver.target, vver.target);
  await c.waitForDeployment();
  const secret = 12345n,
    pk = point(4567n),
    electionHash = hashElectionId(poseidon, "direct-test");
  const depth = [
    ...fs
      .readFileSync(
        path.join(
          root,
          "circuits/build/VoteProofCombined/VoteProofCombined.sym",
        ),
        "utf8",
      )
      .matchAll(/,main\.pathElements\[(\d+)\]/g),
  ].length;
  const leaves = Array(2 ** depth).fill(0n);
  leaves[0] = H(coords(point(secret)).map(BigInt));
  const layers = [leaves];
  for (let k = 0; k < depth; k++) {
    const next = [];
    for (let j = 0; j < layers[k].length; j += 2)
      next.push(H([layers[k][j], layers[k][j + 1]]));
    layers.push(next);
  }
  const endDate = Number((await ethers.provider.getBlock("latest")).timestamp) + 86400;
  await (
    await c.setElectionInfo("direct-test", "Direct", 0, endDate)
  ).wait();
  for (const name of ["A", "B"]) await (await c.addCandidate(name)).wait();
  await (await c.setMerkleRoot(ethers.toBeHex(layers[depth][0], 32))).wait();
  await (await c.setElectionCryptoParams(electionHash, ...coords(pk))).wait();
  await (
    await c.registerTrustees(
      trustees.map((t) => t.address),
      threshold,
    )
  ).wait();
  for (let i = 0; i < trustees.length; i++)
    await (
      await c.setTrusteePublicKey(
        trustees[i].address,
        ...coords(point(100 + i)),
      )
    ).wait();
  await (await c.startElection()).wait();
  const encrypted = await encryptVote(bj, ...coords(pk), 2, [0]);
  assert(encrypted.r.every(r => BigInt(r) > 0n && BigInt(r) < bj.subOrder));
  const ballot = Object.fromEntries(["C1x", "C1y", "C2x", "C2y"].map(key => [key, encrypted[key]]));
  const proof = await prove("VoteProofCombined", {
    sk: String(secret),
    hash_pk: String(leaves[0]),
    root: String(layers[depth][0]),
    pathElements: Array.from({ length: depth }, (_, k) => String(layers[k][1])),
    pathIndices: Array(depth).fill("0"),
    election_hash: String(electionHash),
    PKx: coords(pk)[0],
    PKy: coords(pk)[1],
    r: encrypted.r,
    m: encrypted.m,
    ...ballot,
  });
  const packet = {
    proof: proof.proof,
    publicSignals: proof.publicSignals,
    votePayload: {
      nullifier: ethers.toBeHex(proof.publicSignals[0], 32),
      hashCipherAll: ethers.toBeHex(proof.publicSignals[1], 32),
      cid: "ipfs://test-ballot",
    },
  };
  const vkey = JSON.parse(
    fs.readFileSync(
      path.join(
        root,
        "circuits/build/VoteProofCombined/VoteProofCombined_vkey.json",
      ),
    ),
  );
  const fetch = async (cid) => {
    if (cid !== packet.votePayload.cid) throw new Error("Missing CID");
    return ballot;
  };
  const endpoints = await Promise.all(
    trustees.map(async (t) => ({
      address: t.address,
      request: await createTrusteeApprover(c, t, vkey, fetch),
    })),
  );
  const invalidPacket = structuredClone(packet);
  invalidPacket.publicSignals[2] = String(BigInt(invalidPacket.publicSignals[2]) + 1n);
  await assert.rejects(collectDirectApprovals({ packet: invalidPacket, trustees: endpoints, threshold }), /Insufficient/);
  const approvals = await collectDirectApprovals({
    packet,
    trustees: endpoints,
    threshold,
  });
  const sigs = approvals.map((x) => x.signature),
    payload = packet.votePayload;
  assert.equal(await c.acceptedVoteCount(), 0n);
  const direct = c.connect(voter);
  await assert.rejects(
    direct.submitVoteDirect(
      payload.nullifier,
      payload.hashCipherAll,
      payload.cid,
      sigs.slice(0, threshold - 1),
    ),
    /Not enough signatures/,
  );
  await assert.rejects(
    direct.submitVoteDirect(
      payload.nullifier,
      payload.hashCipherAll,
      payload.cid,
      Array(threshold).fill(sigs[0]),
    ),
    /Duplicate trustee signatures/,
  );
  await assert.rejects(
    direct.submitVoteDirect(
      payload.nullifier,
      payload.hashCipherAll,
      "ipfs://modified",
      sigs,
    ),
    /Signer not trustee/,
  );
  await assert.rejects(
    direct.submitVoteWithTrusteeSignatures(
      payload.nullifier,
      payload.hashCipherAll,
      payload.cid,
      sigs,
    ),
    /Not authorized/,
  );
  const digest = await c.getVoteApprovalDigest(payload.nullifier, payload.hashCipherAll, payload.cid);
  const unregistered = await attacker.signMessage(ethers.getBytes(digest));
  await assert.rejects(direct.submitVoteDirect(payload.nullifier, payload.hashCipherAll, payload.cid,
    [unregistered, ...sigs.slice(1)]), /Signer not trustee/);
  assert.equal(await c.acceptedVoteCount(), 0n);
  assert.equal(await c.isNullifierUsed(payload.nullifier), false);
  await assert.rejects(
    collectDirectApprovals({
      packet,
      trustees: endpoints.map((t) => ({
        ...t,
        request: async () => {
          throw new Error("offline");
        },
      })),
      threshold,
    }),
    /Insufficient/,
  );
  await assert.rejects(
    collectDirectApprovals({
      packet,
      trustees: [endpoints[0], endpoints[0]],
      threshold: 2,
    }),
    /Duplicate/,
  );
  const boundarySnapshot = await ethers.provider.send("evm_snapshot", []);
  const endAt = Number((await c.info()).endDate);
  await ethers.provider.send("evm_setNextBlockTimestamp", [endAt - 1]);
  const beforeDeadline = await (await c.connect(voter).submitVoteDirect(payload.nullifier, payload.hashCipherAll, payload.cid, sigs)).wait();
  assert.equal(Number((await ethers.provider.getBlock(beforeDeadline.blockNumber)).timestamp), endAt - 1);
  await assert.rejects(c.connect(admin).endElection.staticCall(), /Voting deadline not reached/);
  await ethers.provider.send("evm_revert", [boundarySnapshot]);
  const snapshot = await ethers.provider.send("evm_snapshot", []);
  const copied = await (await c.connect(attacker).submitVoteDirect(payload.nullifier, payload.hashCipherAll, payload.cid, sigs)).wait();
  assert.equal(Number(copied.status), 1);
  await assert.rejects(direct.submitVoteDirect(payload.nullifier, payload.hashCipherAll, payload.cid, sigs), /Double vote detected/);
  assert.equal(await c.acceptedVoteCount(), 1n);
  await ethers.provider.send("evm_revert", [snapshot]);
  await assert.rejects(c.connect(admin).endElection(), /Voting deadline not reached/);
  assert.equal((await c.info()).status, 1n);
  const result = await submitDirect({
    packet,
    votingContract: direct,
    trustees: endpoints,
    threshold,
  });
  assert.equal(await c.acceptedVoteCount(), 1n);
  assert.equal(await c.isNullifierUsed(payload.nullifier), true);
  const events = result.receipt.logs
    .map((x) => {
      try {
        return c.interface.parseLog(x);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  assert.equal(events.filter((x) => x.name === "VotePublished").length, 1);
  const directEvent = events.find((x) => x.name === "VoteSubmittedDirect");
  assert.equal(directEvent.args.submitter, voter.address);
  await assert.rejects(
    c
      .connect(attacker)
      .submitVoteDirect(
        payload.nullifier,
        payload.hashCipherAll,
        payload.cid,
        sigs,
      ),
    /Double vote detected/,
  );
  await assert.rejects(c.connect(admin).submitVoteWithTrusteeSignatures(payload.nullifier, payload.hashCipherAll, payload.cid, sigs), /Double vote detected/);
  await assert.rejects(c.connect(admin).endElection(), /Voting deadline not reached/);
  assert.equal((await c.info()).status, 1n);
  const deadline = Number((await c.info()).endDate);
  await ethers.provider.send("evm_setNextBlockTimestamp", [deadline]);
  await ethers.provider.send("evm_mine", []);
  await assert.rejects(direct.submitVoteDirect(payload.nullifier, payload.hashCipherAll, payload.cid, sigs), /Voting deadline passed/);
  await assert.rejects(c.connect(admin).submitVoteWithTrusteeSignatures(payload.nullifier, payload.hashCipherAll, payload.cid, sigs), /Voting deadline passed/);
  await (await c.connect(voter).endElection()).wait();
  assert.equal((await c.info()).status, 2n);
  await assert.rejects(c.connect(admin).endElection(), /Not active/);
  console.log("PASS: admin cannot close early; both paths reject at deadline; non-admin can close afterward");
  console.log(
    `PASS: real voter proof and ${threshold} independent trustee checks; non-admin direct receipt gas=${result.receipt.gasUsed}; rejections preserve state; copied submission cannot commit twice`,
  );
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
