"use strict";

const fs = require("fs");
const path = require("path");
const utils = require("ffjavascript").utils;
const { performance } = require("perf_hooks");

const { BabyJubPoint, Fr } = require("../javascript/BabyJubPoint.js");
const {
  ProofOfVoteValidity,
  verifyVoteValidity,
} = require("../javascript/ProofOfVoteValidity.js");
const Schnorr = require("../javascript/SchnorrSignature.js");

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

// ===== timing CSV (online voter-side) =====
const DATA_DIR = path.resolve("data");
const VOTER_ONLINE_CSV = path.join(DATA_DIR, "time_online_voter.csv");
function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
function ensureCsv(fp, header) {
  if (!fs.existsSync(fp)) fs.writeFileSync(fp, header, "utf8");
}
function appendCsv(fp, row) {
  fs.appendFileSync(fp, row, "utf8");
}

function bi(x) {
  if (typeof x === "bigint") return x;
  if (typeof x === "number") return BigInt(x);
  if (typeof x === "string") return BigInt(x.trim());
  throw new Error(`Cannot convert to BigInt: ${x}`);
}

function normalizeSchnorrSig(sig) {
  if (!sig) return null;

  if (Array.isArray(sig) && sig.length >= 2) return { e: sig[0], s: sig[1] };
  if (sig.e != null && sig.s != null) return { e: sig.e, s: sig.s };
  if (sig.E != null && sig.S != null) return { e: sig.E, s: sig.S };
  if (sig.sigE != null && sig.sigS != null) return { e: sig.sigE, s: sig.sigS };
  return null;
}

function trySchnorrSign(skStr, msgArr) {
  if (!skStr) return null;
  if (!Schnorr || typeof Schnorr.sign !== "function") return null;

  const sk = bi(skStr);

  try {
    return normalizeSchnorrSig(Schnorr.sign(sk, msgArr));
  } catch (_) {}

  try {
    return normalizeSchnorrSig(Schnorr.sign(msgArr, sk));
  } catch (_) {}

  try {
    return normalizeSchnorrSig(
      Schnorr.sign(sk, msgArr[0], msgArr[1], msgArr[2], msgArr[3]),
    );
  } catch (_) {}

  return null;
}

function pickVoters(reg) {
  if (Array.isArray(reg.voters)) return reg.voters;
  if (Array.isArray(reg.voterList)) return reg.voterList;
  if (Array.isArray(reg.accounts)) return reg.accounts;
  throw new Error(
    "registration.json thiếu mảng voters (voters/voterList/accounts).",
  );
}

function decompressCompressedPk(pkCompressedDecStr) {
  const pkBig = bi(pkCompressedDecStr);
  const buf = utils.leInt2Buff(pkBig, 32);
  const tmp = new BabyJubPoint();
  const [x, y] = tmp.decompress(buf);
  return new BabyJubPoint(x, y);
}

async function main() {
  ensureDir(DATA_DIR);
  ensureCsv(
    VOTER_ONLINE_CSV,
    "VoteIndex,VoterIndex,VoteGen(ms),Verify(ms),Sign(ms),Total(ms)\n",
  );

  const reg = readJson("data/registration.json");
  const election = readJson("data/election.json");

  const voters = pickVoters(reg);

  const electionPkCompressed =
    election.electionPublicKeyCompressed ??
    election.electionPublicKey ??
    election.key;
  if (!electionPkCompressed) {
    throw new Error("data/election.json thiếu electionPublicKeyCompressed.");
  }

  const H = decompressCompressedPk(electionPkCompressed);

  const bbCount = 1;
  const bulletinBoardsSrc = election.bulletinBoards || [];
  const bulletinBoards = bulletinBoardsSrc.length ? [bulletinBoardsSrc[0]] : [];

  const outVotes = [];
  const votesByBB = Array.from({ length: bbCount }, () => []);

  const N = Math.min(reg.votesToGenerate ?? voters.length, voters.length);

  for (let i = 0; i < N; i++) {
    const tTotal0 = performance.now();

    const v = voters[i];
    const voterIndex = Number(v.index ?? v.voterId ?? v.id ?? i);

    const bbIndex = 0;

    const choice = Number(v.choice ?? i % 2);
    if (choice !== 0 && choice !== 1)
      throw new Error(`choice phải 0/1, got=${choice} at i=${i}`);

    const prover = new ProofOfVoteValidity(H);

    const tGen0 = performance.now();
    let encryptedVote, commitment, c, proof;
    for (let tries = 0; tries < 50; tries++) {
      const out = prover.voteCommit(choice);
      encryptedVote = out.encryptedVote;
      commitment = out.commitment;

      c = mimcjs.multiHash([
        encryptedVote.X.x,
        encryptedVote.X.y,
        encryptedVote.Y.x,
        encryptedVote.Y.y,
        commitment.A1.x,
        commitment.A1.y,
        commitment.B1.x,
        commitment.B1.y,
        commitment.A2.x,
        commitment.A2.y,
        commitment.B2.x,
        commitment.B2.y,
      ]);

      proof = prover.generateProof(c);

      const d1 = proof.d1 instanceof Fr ? proof.d1.n : BigInt(proof.d1);
      const d2 = proof.d2 instanceof Fr ? proof.d2.n : BigInt(proof.d2);
      if (d1 >= 0n && d2 >= 0n) break;

      if (tries === 49) throw new Error("Retry quá nhiều do d1/d2 âm");
    }
    const tGen1 = performance.now();

    const tVer0 = performance.now();
    const ok = verifyVoteValidity(H, encryptedVote, commitment, c, proof);
    const tVer1 = performance.now();
    if (!ok)
      throw new Error(`verifyVoteValidity fail voterIndex=${voterIndex}`);

    const tSig0 = performance.now();
    const sig = trySchnorrSign(v.sk, [
      encryptedVote.X.x,
      encryptedVote.X.y,
      encryptedVote.Y.x,
      encryptedVote.Y.y,
    ]);
    const tSig1 = performance.now();
    const sigE = sig ? bi(String(sig.e)).toString() : "0";
    const sigS = sig ? bi(String(sig.s)).toString() : "0";

    const votePkg = {
      voterIndex,
      bbIndex,
      choice,

      R: [encryptedVote.X.x.toString(), encryptedVote.X.y.toString()],
      C: [encryptedVote.Y.x.toString(), encryptedVote.Y.y.toString()],

      A1: [commitment.A1.x.toString(), commitment.A1.y.toString()],
      B1: [commitment.B1.x.toString(), commitment.B1.y.toString()],
      A2: [commitment.A2.x.toString(), commitment.A2.y.toString()],
      B2: [commitment.B2.x.toString(), commitment.B2.y.toString()],

      d1: (proof.d1 instanceof Fr ? proof.d1.n : BigInt(proof.d1)).toString(),
      d2: (proof.d2 instanceof Fr ? proof.d2.n : BigInt(proof.d2)).toString(),
      r1: proof.r1.n.toString(),
      r2: proof.r2.n.toString(),

      sigS,
      sigE,

      c: c.toString(),
    };

    votesByBB[0].push(votePkg);
    outVotes.push(votePkg);

    const choiceLabel = choice === 1 ? "YES" : "NO";

    console.log(`vote ok voterIndex=${voterIndex} -> ${choiceLabel} -> BB#0`);

    const tTotal1 = performance.now();
    appendCsv(
      VOTER_ONLINE_CSV,
      `${i + 1},${voterIndex},${(tGen1 - tGen0).toFixed(3)},${(tVer1 - tVer0).toFixed(3)},${(tSig1 - tSig0).toFixed(3)},${(tTotal1 - tTotal0).toFixed(3)}\n`,
    );
  }

  const out = {
    generatedAt: new Date().toISOString(),
    voteContainer: election.voteContainer,
    bulletinBoards,
    bbCount, // = 1
    electionPublicKeyCompressed: String(electionPkCompressed),
    votes: outVotes,
    votesByBB, // only index 0
  };

  writeJson("data/pending_votes.json", out);
  console.log("\nSaved data/pending_votes.json");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
