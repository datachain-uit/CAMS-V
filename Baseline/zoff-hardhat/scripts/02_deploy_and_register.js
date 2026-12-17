"use strict";

const fs = require("fs");
const path = require("path");
const hre = require("hardhat");
const { ethers } = hre;
const { keyGenRand } = require("../javascript/BabyJubPoint.js");
const { performance } = require("perf_hooks");

// ===== timing CSV (deploy & registration setup) =====
const DATA_DIR = path.resolve("data");
const CSV_PATH = path.join(DATA_DIR, "time_setup_deploy_and_register.csv");
function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
function ensureCsv(fp, header) {
  if (!fs.existsSync(fp)) fs.writeFileSync(fp, header, "utf8");
}
function appendCsv(fp, row) {
  fs.appendFileSync(fp, row, "utf8");
}

function readJson(p) {
  const abs = path.resolve(p);
  if (!fs.existsSync(abs)) {
    throw new Error(`Missing file: ${abs}. Run script 01_prepare_registration.js first.`);
  }
  return JSON.parse(fs.readFileSync(abs, "utf8"));
}

function writeJson(p, obj) {
  const abs = path.resolve(p);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, JSON.stringify(obj, null, 2));
}

async function main() {
  const run0 = performance.now();

  const reg = readJson("data/registration.json");

  const [admin, dec1, dec2, bb1] = await ethers.getSigners();

  const Vote = await ethers.getContractFactory("VoteContainer", admin);
  const d0 = performance.now();
  const vote = await Vote.deploy();
  await vote.waitForDeployment();
  const d1 = performance.now();

  const voteAddr = await vote.getAddress();
  console.log("VoteContainer deployed:", voteAddr);

  // 1) addMerkleRoot
  // reg.merkleRoot đang là string (decimal). Convert sang BigInt cho chắc.
  const merkleRoot = BigInt(reg.merkleRoot);
  const r0 = performance.now();
  let tx = await vote.addMerkleRoot(merkleRoot);
  const rcRoot = await tx.wait();
  const r1 = performance.now();
  console.log("addMerkleRoot ok:", merkleRoot.toString());

  const decryptors = [];
  let decryptorTxMsSum = 0;
  let decryptorGasSum = 0n;
  for (const decSigner of [dec1, dec2]) {
    const kp = keyGenRand();
    const pkCompressed = BigInt(kp.Public_key); // BigInt

    const dk0 = performance.now();
    tx = await vote.addDecryptorPublicKey(decSigner.address, pkCompressed);
    const rc = await tx.wait();
    const dk1 = performance.now();
    decryptorTxMsSum += dk1 - dk0;
    decryptorGasSum += BigInt(rc?.gasUsed?.toString?.() ?? "0");

    decryptors.push({
      ethAddress: decSigner.address,
      pkCompressed: pkCompressed.toString(),
      pk: { x: kp.Public_point.x.toString(), y: kp.Public_point.y.toString() },
      sk: BigInt(kp.Secret_in_field).toString(), // chỉ để test local
    });

    console.log("addDecryptorPublicKey ok:", decSigner.address, pkCompressed.toString());
  }

  let bbTxMsSum = 0;
  let bbGasSum = 0n;
  for (const bbSigner of [bb1]) {
    const b0 = performance.now();
    tx = await vote.addEligibleBulletinBoards(bbSigner.address);
    const rc = await tx.wait();
    const b1 = performance.now();
    bbTxMsSum += b1 - b0;
    bbGasSum += BigInt(rc?.gasUsed?.toString?.() ?? "0");
    console.log("addEligibleBulletinBoards ok:", bbSigner.address);
  }

  const electionKey = await vote.endRegistration.staticCall();
  const e0 = performance.now();
  tx = await vote.endRegistration();
  const rcEnd = await tx.wait();
  const e1 = performance.now();

  console.log("endRegistration ok");
  console.log("Election public key (compressed) =", electionKey.toString());

  const out = {
    voteContainer: voteAddr,
    merkleRoot: merkleRoot.toString(),
    electionPublicKeyCompressed: electionKey.toString(),
    decryptors,
    bulletinBoards: [bb1.address],
  };

  writeJson("data/election.json", out);
  console.log("Saved data/election.json");

  // write timing CSV
  ensureDir(DATA_DIR);
  ensureCsv(
    CSV_PATH,
    "Run,Deploy(ms),AddMerkleRootTx(ms),AddMerkleRootGas,AddDecryptorsTx(ms),AddDecryptorsGas,AddBBTx(ms),AddBBGas,EndRegistrationTx(ms),EndRegistrationGas,Total(ms)\n",
  );
  const run1 = performance.now();
  appendCsv(
    CSV_PATH,
    `1,${(d1 - d0).toFixed(3)},${(r1 - r0).toFixed(3)},${(rcRoot?.gasUsed?.toString?.() ?? "0")},${decryptorTxMsSum.toFixed(3)},${decryptorGasSum.toString()},${bbTxMsSum.toFixed(3)},${bbGasSum.toString()},${(e1 - e0).toFixed(3)},${(rcEnd?.gasUsed?.toString?.() ?? "0")},${(run1 - run0).toFixed(3)}\n`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});