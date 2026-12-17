"use strict";

const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { ethers } = hre;
const { performance } = require("perf_hooks");

const utils = require("ffjavascript").utils;

const MerkleTree = require("../javascript/merkle.js");
const { BabyJubPoint, Fr } = require("../javascript/BabyJubPoint.js");
const { verifyVoteValidity } = require("../javascript/ProofOfVoteValidity.js");
const Schnorr = require("../javascript/SchnorrSignature.js");

const BB_INDEX = 0;     // ballot box index (bb signer = signers[3 + BB_INDEX])
const BATCH_SIZE = 10;  // batch = 10

// ===== timing CSV (online BB off-chain) =====
const DATA_DIR = path.resolve("data");
const BB_OFFCHAIN_CSV = path.join(DATA_DIR, "time_online_bb_offchain.csv");
function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
function ensureCsv(fp, header) {
  if (!fs.existsSync(fp)) fs.writeFileSync(fp, header, "utf8");
}
function appendCsv(fp, row) {
  fs.appendFileSync(fp, row, "utf8");
}

let mimcjs;
try {
  mimcjs = require("circomlib/src/mimc7.js");
} catch (e) {
  mimcjs = require("../javascript/node_modules/circomlib/src/mimc7.js");
}

function readJson(p) {
  const abs = path.resolve(p);
  if (!fs.existsSync(abs)) throw new Error(`Missing file: ${abs}`);
  return JSON.parse(fs.readFileSync(abs, "utf8"));
}
function writeJson(p, obj) {
  const abs = path.resolve(p);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, JSON.stringify(obj, null, 2));
}

function bi(x) {
  if (typeof x === "bigint") return x;
  if (typeof x === "number") return BigInt(x);
  if (typeof x === "string") return BigInt(x.trim());
  throw new Error(`Cannot convert to BigInt: ${x}`);
}

function asPoint2(arr, name) {
  if (!Array.isArray(arr) || arr.length !== 2) throw new Error(`Bad point ${name}`);
  return new BabyJubPoint(bi(arr[0]), bi(arr[1]));
}

function pointToStr2(p) {
  return [p.x.toString(), p.y.toString()];
}

async function readPointFromContract(contract, name) {

  if (typeof contract[name] === "function") {
    try {
      const v = await contract[name]();
      if (v && v.x != null && v.y != null) return [v.x, v.y];
      if (Array.isArray(v) && v.length >= 2) return [v[0], v[1]];
      if (v && v[0] != null && v[1] != null) return [v[0], v[1]];
    } catch (_) {}
  }

  const sig = `${name}(uint256)`;
  const fn = contract[sig];
  if (typeof fn === "function") {
    const x = await fn(0);
    const y = await fn(1);
    return [x, y];
  }

  throw new Error(
    `Cannot read ${name} from contract. ABI must have either ${name}() or ${name}(uint256).`,
  );
}

function getElectionPubKeyAffine(election) {
  const comp = election.electionPublicKeyCompressed ?? election.electionPublicKey ?? election.key;
  if (!comp) throw new Error("election.json missing electionPublicKeyCompressed");

  const buf = utils.leInt2Buff(bi(comp), 32);
  const tmp = new BabyJubPoint();
  const [x, y] = tmp.decompress(buf);
  return new BabyJubPoint(x, y);
}

function pickVoters(reg) {
  if (Array.isArray(reg.voters)) return reg.voters;
  if (Array.isArray(reg.voterList)) return reg.voterList;
  if (Array.isArray(reg.accounts)) return reg.accounts;
  throw new Error("registration.json thiếu mảng voters (voters/voterList/accounts).");
}

function getVoterPk(v) {
  if (v.pk && v.pk.x != null && v.pk.y != null) return { x: bi(v.pk.x), y: bi(v.pk.y) };
  if (v.x != null && v.y != null) return { x: bi(v.x), y: bi(v.y) };
  if (v.pkX != null && v.pkY != null) return { x: bi(v.pkX), y: bi(v.pkY) };
  throw new Error("Voter thiếu public key fields (pk{x,y} hoặc x,y).");
}

function getVoterPkCompressed(v) {
  if (v.pkCompressed != null) return bi(v.pkCompressed).toString();
  if (v.publicKeyCompressed != null) return bi(v.publicKeyCompressed).toString();
  if (v.Public_key != null) return bi(v.Public_key).toString();
  return null;
}

function pickVotesForBB(pending, bbIndex, batchSize) {
  if (pending.votesByBB && Array.isArray(pending.votesByBB[bbIndex])) {
    const arr = pending.votesByBB[bbIndex];
    return batchSize ? arr.slice(0, batchSize) : arr;
  }
  if (Array.isArray(pending.votes)) {
    const arr = pending.votes.filter((v) => Number(v.bbIndex ?? 0) === bbIndex);
    return batchSize ? arr.slice(0, batchSize) : arr;
  }
  throw new Error("pending_votes.json thiếu votesByBB hoặc votes");
}

function normalizeVote(v) {
  const voterIndex = Number(v.voterIndex ?? v.index ?? v.voterId ?? v.id);
  if (!Number.isFinite(voterIndex)) throw new Error("vote missing voterIndex");

  const R = v.R ?? v.r ?? v.rs;
  const C = v.C ?? v.c ?? v.cs;
  if (!R || !C) throw new Error(`vote ${voterIndex} missing R/C`);

  const A1 = v.A1 ?? (v.commitment ? v.commitment.A1 : null);
  const B1 = v.B1 ?? (v.commitment ? v.commitment.B1 : null);
  const A2 = v.A2 ?? (v.commitment ? v.commitment.A2 : null);
  const B2 = v.B2 ?? (v.commitment ? v.commitment.B2 : null);

  const d1 = v.d1;
  const d2 = v.d2;
  const r1 = v.r1;
  const r2 = v.r2;
  const cval = v.c ?? v.challenge;

  if (!A1 || !B1 || !A2 || !B2) throw new Error(`vote ${voterIndex} missing commitments A1..B2`);
  if (d1 == null || d2 == null || r1 == null || r2 == null)
    throw new Error(`vote ${voterIndex} missing proof scalars`);
  if (cval == null) throw new Error(`vote ${voterIndex} missing c (challenge)`);

  const sigS = v.sigS ?? v.S ?? v.s;
  const sigE = v.sigE ?? v.E ?? v.e;

  return {
    voterIndex,
    choice: v.choice, // optional
    R,
    C,
    A1,
    B1,
    A2,
    B2,
    d1: String(d1),
    d2: String(d2),
    r1: String(r1),
    r2: String(r2),
    c: String(cval),
    sigS: sigS != null ? String(sigS) : null,
    sigE: sigE != null ? String(sigE) : null,
  };
}

function toHexU32(i) {
  return "0x" + Number(i).toString(16).padStart(8, "0");
}

async function main() {
  const script0 = performance.now();
  ensureDir(DATA_DIR);
  ensureCsv(BB_OFFCHAIN_CSV, "BatchNo,BBIndex,VotesInBatch,OffchainProcess(ms),TotalScript(ms)\n");

  const sep = process.argv.indexOf("--");
  const extra = sep >= 0 ? process.argv.slice(sep + 1) : [];

  const bbIndex = extra[0] != null ? Number(extra[0]) : BB_INDEX;
  const batchSize = extra[1] != null ? Number(extra[1]) : BATCH_SIZE;
  const batchNo = extra[2] != null ? Number(extra[2]) : 0;

  if (!Number.isInteger(bbIndex) || bbIndex < 0) throw new Error(`Bad bbIndex=${bbIndex}`);
  if (!Number.isInteger(batchSize) || batchSize <= 0) throw new Error(`Bad batchSize=${batchSize}`);

  const reg = readJson("data/registration.json");
  const election = readJson("data/election.json");
  const pending = readJson("data/pending_votes.json");

  const voters = pickVoters(reg);
  const merkleDepth = reg.merkleDepth ?? reg.MERKLE_DEPTH ?? 8;
  const treeSize = 1 << merkleDepth;

  const [admin] = await ethers.getSigners();
  const voteAddr = election.voteContainer;
  if (!voteAddr) throw new Error("election.json missing voteContainer");

  const Vote = await ethers.getContractFactory("VoteContainer", admin);
  const vote = Vote.attach(voteAddr);

  const prevRootOnchain = (await vote.merkleRoot()).toString();
  const prevRchain = await readPointFromContract(vote, "R");
  const prevCchain = await readPointFromContract(vote, "C");

  const prevR = new BabyJubPoint(bi(prevRchain[0].toString()), bi(prevRchain[1].toString()));
  const prevC = new BabyJubPoint(bi(prevCchain[0].toString()), bi(prevCchain[1].toString()));

  const H = getElectionPubKeyAffine(election);

  const statePath = "data/bb_state.json";
  let leavesState = null;

  if (fs.existsSync(path.resolve(statePath))) {
    const st = readJson(statePath);
    if (Array.isArray(st.leaves) && st.leaves.length === treeSize) {
      leavesState = st.leaves.map((lv, idx) => {
        if (lv === 0 || lv === "0" || lv === 0n) return 0n;
        if (lv && lv.x != null && lv.y != null) return { x: bi(lv.x), y: bi(lv.y) };
        throw new Error(`bb_state.json bad leaf at ${idx}`);
      });
    }
  }

  if (!leavesState) {
    leavesState = Array(treeSize).fill(0n);
    for (let i = 0; i < Math.min(voters.length, treeSize); i++) {
      const pk = getVoterPk(voters[i]);
      leavesState[i] = { x: pk.x, y: pk.y };
    }
  }

  const merkle = new MerkleTree();
  merkle.addLeaves(leavesState, true);
  merkle.makeTree();
  const computedPrevRoot = merkle.getMerkleRoot().toString();

  if (computedPrevRoot !== prevRootOnchain) {
    throw new Error(
      `Merkle root mismatch!\n` +
        `  on-chain prevRoot = ${prevRootOnchain}\n` +
        `  bb_state prevRoot = ${computedPrevRoot}\n` +
        `Bạn đã cast batch trước đó mà bb_state.json chưa sync, hoặc registration/voters list khác.`,
    );
  }

  let R = prevR;
  let C = prevC;

  const voterPubKeyArray = [];
  const rs = [];
  const cs = [];
  const ss = [];
  const es = [];
  const a1s = [];
  const a2s = [];
  const b1s = [];
  const b2s = [];
  const d1s = [];
  const d2s = [];
  const r1s = [];
  const r2s = [];
  const voterHexId = [];
  const proofArr = [];

  let workingLeaves = leavesState.slice();

  const allRawVotes = pickVotesForBB(pending, bbIndex);
  const remainingRawVotes = allRawVotes.filter((v) => {
    const idx = Number(v.voterIndex ?? v.index ?? v.voterId ?? v.id);
    if (!Number.isFinite(idx)) return false;
    if (idx < 0 || idx >= treeSize) return false;
    return workingLeaves[idx] !== 0n;
  });

  const rawVotes = remainingRawVotes.slice(0, batchSize);

  if (rawVotes.length === 0) {
    console.log(`BB#${bbIndex}: no remaining pending votes. Nothing to do.`);

    writeJson("data/cast_batches.json", {
      batches: [],
      meta: {
        voteContainer: voteAddr,
        count: 0,
        note: "No remaining pending votes for this BB (all corresponding leaves already 0).",
      },
    });

    const stateOut = {
      updatedAt: new Date().toISOString(),
      merkleDepth,
      prevRoot: prevRootOnchain,
      nextRoot: prevRootOnchain,
      leaves: workingLeaves.map((lv) => (lv === 0n ? "0" : { x: lv.x.toString(), y: lv.y.toString() })),
    };
    writeJson("data/bb_state.json", stateOut);

    const script1 = performance.now();
    appendCsv(BB_OFFCHAIN_CSV, `${batchNo},${bbIndex},0,0,${(script1 - script0).toFixed(3)}\n`);
    return;
  }

  console.log(
    `BB#${bbIndex}: processing batch=${rawVotes.length}/${batchSize}, remaining=${remainingRawVotes.length}/${allRawVotes.length}`,
  );

  const votes = rawVotes.map(normalizeVote);

  const off0 = performance.now();

  for (let k = 0; k < votes.length; k++) {
    const v = votes[k];
    const idx = v.voterIndex;

    if (idx < 0 || idx >= treeSize) throw new Error(`voterIndex out of range: ${idx}`);
    if (workingLeaves[idx] === 0n) throw new Error(`voterIndex=${idx} already voted (leaf is 0)`);

    const treeNow = new MerkleTree();
    treeNow.addLeaves(workingLeaves, true);
    treeNow.makeTree();

    const pr = treeNow.getProof(idx);
    if (!pr) throw new Error(`Cannot get merkle proof for voterIndex=${idx}`);

    const pathDigest = pr.map((node, level) => {
      if (node == null) throw new Error(`Merkle proof node null at level ${level}`);

      if (typeof node === "bigint") return node.toString();
      if (typeof node === "string" || typeof node === "number") return bi(node).toString();

      if (typeof node === "object") {
        const sib = node.left ?? node.right ?? node.data ?? node.hash ?? node.sibling ?? node.value;
        if (sib == null) {
          console.log("Bad merkle proof node =", node);
          throw new Error(`Unknown merkle proof node shape at level ${level}`);
        }
        return bi(sib).toString();
      }

      throw new Error(`Unknown merkle proof node type at level ${level}: ${typeof node}`);
    });
    proofArr.push(pathDigest);

    const encX = asPoint2(v.R, `R[voter=${idx}]`);
    const encY = asPoint2(v.C, `C[voter=${idx}]`);

    const A1 = asPoint2(v.A1, `A1[voter=${idx}]`);
    const B1 = asPoint2(v.B1, `B1[voter=${idx}]`);
    const A2 = asPoint2(v.A2, `A2[voter=${idx}]`);
    const B2 = asPoint2(v.B2, `B2[voter=${idx}]`);

    const cval = bi(v.c);

    let d1, d2;
    if (v.choice === 1 || v.choice === "1") {
      d1 = new Fr(bi(v.d1));
      d2 = bi(v.d2);
    } else if (v.choice === 0 || v.choice === "0") {
      d1 = bi(v.d1);
      d2 = new Fr(bi(v.d2));
    } else {
      d1 = bi(v.d1);
      d2 = bi(v.d2);
      if (cval !== d1 + d2) {
        throw new Error(`vote ${idx}: c != d1+d2 (missing choice, cannot infer types)`);
      }
    }

    const proof = {
      d1,
      d2,
      r1: new Fr(bi(v.r1)),
      r2: new Fr(bi(v.r2)),
    };

    const encryptedVote = { X: encX, Y: encY };
    const commitment = { A1, B1, A2, B2 };

    const ok = verifyVoteValidity(H, encryptedVote, commitment, cval, proof);
    if (!ok) throw new Error(`verifyVoteValidity FAIL for voterIndex=${idx}`);

    const regV = voters[idx];
    const pkComp = regV ? getVoterPkCompressed(regV) : null;

    if (v.sigE && v.sigS && pkComp && v.sigE !== "0" && v.sigS !== "0") {
      const okSig = Schnorr.verify(bi(v.sigE), bi(v.sigS), pkComp, [
        bi(encX.x),
        bi(encX.y),
        bi(encY.x),
        bi(encY.y),
      ]);
      if (!okSig) throw new Error(`Schnorr signature FAIL for voterIndex=${idx}`);
      ss.push(String(v.sigS));
      es.push(String(v.sigE));
    } else {
      ss.push("0");
      es.push("0");
    }

    voterPubKeyArray.push([
      regV ? String(getVoterPk(regV).x) : "0",
      regV ? String(getVoterPk(regV).y) : "0",
    ]);
    rs.push([encX.x.toString(), encX.y.toString()]);
    cs.push([encY.x.toString(), encY.y.toString()]);

    a1s.push(pointToStr2(A1));
    a2s.push(pointToStr2(A2));
    b1s.push(pointToStr2(B1));
    b2s.push(pointToStr2(B2));

    d1s.push(d1 instanceof Fr ? d1.n.toString() : d1.toString());
    d2s.push(d2 instanceof Fr ? d2.n.toString() : d2.toString());
    r1s.push(proof.r1.n.toString());
    r2s.push(proof.r2.n.toString());

    voterHexId.push(toHexU32(idx));

    R = R.add(encX);
    C = C.add(encY);

    workingLeaves[idx] = 0n;
  }

  const off1 = performance.now();

  const treeAfter = new MerkleTree();
  treeAfter.addLeaves(workingLeaves, true);
  treeAfter.makeTree();
  const nextRoot = treeAfter.getMerkleRoot().toString();

  const finalOutput = [
    prevRootOnchain,
    pointToStr2(prevR),
    pointToStr2(prevC),
    nextRoot,
    pointToStr2(R),
    pointToStr2(C),
    pointToStr2(H),
    voterHexId,
    voterPubKeyArray,
    proofArr,
    rs,
    cs,
    ss,
    es,
    a1s,
    a2s,
    b1s,
    b2s,
    d1s,
    d2s,
    r1s,
    r2s,
  ];

  writeJson("data/bb_input.json", finalOutput);

  const castBatches = {
    batches: [
      {
        bbIndex,
        proof: {
          a: ["0", "0"],
          b: [
            ["0", "0"],
            ["0", "0"],
          ],
          c: ["0", "0"],
        },
        prevRoot: prevRootOnchain,
        prevVoteR: pointToStr2(prevR),
        prevVoteC: pointToStr2(prevC),
        nextRoot: nextRoot,
        newVoteR: pointToStr2(R),
        newVoteC: pointToStr2(C),
      },
    ],
    meta: {
      voteContainer: voteAddr,
      count: votes.length,
      note: "Replace proof.{a,b,c} with REAL ZoKrates proof before running castVote",
    },
  };
  writeJson("data/cast_batches.json", castBatches);

  const stateOut = {
    updatedAt: new Date().toISOString(),
    merkleDepth,
    prevRoot: prevRootOnchain,
    nextRoot,
    leaves: workingLeaves.map((lv) => (lv === 0n ? "0" : { x: lv.x.toString(), y: lv.y.toString() })),
  };
  writeJson("data/bb_state.json", stateOut);

  console.log("OK: verified votes =", votes.length);
  console.log("prevRoot =", prevRootOnchain);
  console.log("nextRoot =", nextRoot);
  console.log("newR =", pointToStr2(R));
  console.log("newC =", pointToStr2(C));

  const script1 = performance.now();
  appendCsv(
    BB_OFFCHAIN_CSV,
    `${batchNo},${bbIndex},${votes.length},${(off1 - off0).toFixed(3)},${(script1 - script0).toFixed(3)}\n`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});