"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const hre = require("hardhat");
const { ethers } = hre;
const utils = require("ffjavascript").utils;
const { performance } = require("perf_hooks");

const { BabyJubPoint, G, Fr } = require("../javascript/BabyJubPoint.js");

// ===== timing CSV (offline) + summary (online/offline) =====
const DATA_DIR = path.resolve("data");
const OFFLINE_CSV = path.join(DATA_DIR, "time_offline_decrypt.csv");
const SUMMARY_CSV = path.join(DATA_DIR, "time_summary_online_offline.csv");

function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
function ensureCsv(fp, header) {
  if (!fs.existsSync(fp)) fs.writeFileSync(fp, header, "utf8");
}
function appendCsv(fp, row) {
  fs.appendFileSync(fp, row, "utf8");
}

function readCsvSumMs(filePath, columnName) {
  if (!fs.existsSync(filePath)) return 0;

  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) return 0;

  const lines = raw.split(/\r?\n/);
  if (lines.length < 2) return 0;

  const header = lines[0].split(",").map((s) => s.trim());
  const idx = header.indexOf(columnName);
  if (idx < 0) return 0;

  let sum = 0;
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    const v = Number(cols[idx] ?? 0);
    if (Number.isFinite(v)) sum += v;
  }
  return sum;
}

function readOfflineTotalMs() {

  return readCsvSumMs(OFFLINE_CSV, "Duration(ms)");
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(path.resolve(p), "utf8"));
}
function bi(x) {
  return BigInt(String(x));
}

function runZokrates(cwdHost, workdirInContainer, zokratesArgs, stdinStr) {
  const dockerArgs = [
    "run",
    "--rm",
    ...(stdinStr ? ["-i"] : []),
    "--entrypoint",
    "zokrates",
    "-v",
    `${cwdHost}:/home/zokrates/code`,
    "-w",
    workdirInContainer,
    "zokrates/zokrates:0.7.6",
    ...zokratesArgs,
  ];

  const input =
    stdinStr != null
      ? stdinStr.endsWith("\n")
        ? stdinStr
        : stdinStr + "\n"
      : undefined;

  const r = spawnSync(
    "docker",
    dockerArgs,
    input ? { input } : { stdio: ["pipe", "inherit", "inherit"] },
  );
  if (r.status !== 0) {
    throw new Error(`ZoKrates failed: ${zokratesArgs.join(" ")}`);
  }
}

function normalizeProof(proofJson) {
  const p = proofJson.proof ?? proofJson;
  if (!p?.a || !p?.b || !p?.c) throw new Error("proof.json missing proof.a/b/c");

  return {
    a: [bi(p.a[0]), bi(p.a[1])],
    b: [
      [bi(p.b[0][0]), bi(p.b[0][1])],
      [bi(p.b[1][0]), bi(p.b[1][1])],
    ],
    c: [bi(p.c[0]), bi(p.c[1])],
  };
}

async function main() {
  ensureDir(DATA_DIR);

  ensureCsv(OFFLINE_CSV, "Step,Index,Duration(ms),Gas(Unit)\n");

  const projectRoot = process.cwd();
  const zokDirHost = path.join(projectRoot, "circuit", "decryption");
  const zokWorkdirInContainer = "/home/zokrates/code/circuit/decryption";

  const election = readJson("data/election.json");

  const Vote = await ethers.getContractFactory("VoteContainer");
  const vote = Vote.attach(election.voteContainer);

  console.log("Ending Vote Casting...");
  const end0 = performance.now();
  const endTx = await vote.endVoteCasting();
  const endRc = await endTx.wait();
  const end1 = performance.now();

  appendCsv(
    OFFLINE_CSV,
    `endVoteCasting,0,${(end1 - end0).toFixed(3)},${endRc?.gasUsed?.toString?.() ?? "0"}\n`,
  );

  const RX = await vote.R(0);
  const RY = await vote.R(1);
  const R = new BabyJubPoint(RX, RY);
  console.log("Aggregated R on-chain:", [RX.toString(), RY.toString()]);

  const outPath = path.join(zokDirHost, "out");
  if (!fs.existsSync(outPath)) {
    console.log("[ZoKrates] compile + setup (once)");
    const cs0 = performance.now();
    runZokrates(projectRoot, zokWorkdirInContainer, ["compile", "-i", "root.zok"]);
    runZokrates(projectRoot, zokWorkdirInContainer, ["setup"]);
    const cs1 = performance.now();

    appendCsv(OFFLINE_CSV, `compileSetup,0,${(cs1 - cs0).toFixed(3)},0\n`);
  }

  for (let i = 0; i < (election.decryptors?.length ?? 0); i++) {
    const decData = election.decryptors[i];
    const decSigner = await ethers.getSigner(decData.ethAddress);
    const voteAsDec = vote.connect(decSigner);

    console.log(`\n--- Decryptor ${i + 1}: ${decData.ethAddress} ---`);

    const skField = new Fr(bi(decData.sk));
    const sR = R.mul(skField);
    const sRCompressed = bi(utils.leBuff2int(sR.compress()));

    const sG = { x: decData.pk.x, y: decData.pk.y };
    const zokInput = [
      [String(sG.x), String(sG.y)],
      [RX.toString(), RY.toString()],
      [sR.x.toString(), sR.y.toString()],
      String(decData.sk),
    ];

    console.log("[ZoKrates] compute-witness --abi --stdin");
    const w0 = performance.now();
    runZokrates(
      projectRoot,
      zokWorkdirInContainer,
      ["compute-witness", "--abi", "--stdin"],
      JSON.stringify(zokInput),
    );
    const w1 = performance.now();
    appendCsv(OFFLINE_CSV, `computeWitness,${i + 1},${(w1 - w0).toFixed(3)},0\n`);

    console.log("[ZoKrates] generate-proof");
    const p0 = performance.now();
    runZokrates(projectRoot, zokWorkdirInContainer, ["generate-proof"]);
    const p1 = performance.now();
    appendCsv(OFFLINE_CSV, `generateProof,${i + 1},${(p1 - p0).toFixed(3)},0\n`);

    const proofJson = JSON.parse(fs.readFileSync(path.join(zokDirHost, "proof.json"), "utf8"));
    const proof = normalizeProof(proofJson);

    console.log("[On-chain] Calling voteDecrypt...");
    const t0 = performance.now();
    const tx = await voteAsDec.voteDecrypt(proof.a, proof.b, proof.c, sRCompressed, {
      gasLimit: 5_000_000,
    });
    const rc = await tx.wait();
    const t1 = performance.now();

    console.log("Partial Decryption submitted!");
    appendCsv(
      OFFLINE_CSV,
      `voteDecryptTx,${i + 1},${(t1 - t0).toFixed(3)},${rc?.gasUsed?.toString?.() ?? "0"}\n`,
    );
  }

  const finalCX = await vote.C(0);
  const finalCY = await vote.C(1);
  const finalC = new BabyJubPoint(finalCX, finalCY);

  console.log("Brute-forcing result...");
  const bf0 = performance.now();
  let result = -1;

  for (let v = 0; v <= 2000; v++) {
    const vScalar = new Fr(BigInt(v));
    const vG = G.mul(vScalar);
    if (vG.x.toString() === finalC.x.toString() && vG.y.toString() === finalC.y.toString()) {
      result = v;
      break;
    }
  }
  const bf1 = performance.now();
  appendCsv(OFFLINE_CSV, `bruteforce,0,${(bf1 - bf0).toFixed(3)},0\n`);

  if (result === -1) {
    console.error("❌ Không tìm thấy kết quả phù hợp. Kiểm tra logic partial decrypt.");
  } else {
    console.log(`\n>>> ELECTION RESULT: ${result} YES votes <<<`);

    const r0 = performance.now();
    const revealTx = await vote.revealVotingResult(result);
    const revealRc = await revealTx.wait();
    const r1 = performance.now();

    appendCsv(
      OFFLINE_CSV,
      `revealResult,0,${(r1 - r0).toFixed(3)},${revealRc?.gasUsed?.toString?.() ?? "0"}\n`,
    );

    console.log("Result verified and election finished!");
  }

  ensureCsv(
    SUMMARY_CSV,
    "OnlineVoter(ms),OnlineBBOffchain(ms),OnlineBBOnchain(ms),OnlineTotal(ms),OfflineTotal(ms),GrandTotal(ms),OnlineTotal(s),OfflineTotal(s),GrandTotal(s)\n",
  );

  const onlineVoter = readCsvSumMs(path.join(DATA_DIR, "time_online_voter.csv"), "Total(ms)");
  const onlineBBOff = readCsvSumMs(
    path.join(DATA_DIR, "time_online_bb_offchain.csv"),
    "OffchainProcess(ms)",
  );
  const onlineBBOn = readCsvSumMs(
    path.join(DATA_DIR, "time_online_bb_batch_onchain.csv"),
    "Total(ms)",
  );

  const offlineTotal = readOfflineTotalMs();
  const onlineTotal = onlineVoter + onlineBBOff + onlineBBOn;
  const grandTotal = onlineTotal + offlineTotal;

  appendCsv(
    SUMMARY_CSV,
    `${onlineVoter.toFixed(3)},${onlineBBOff.toFixed(3)},${onlineBBOn.toFixed(3)},${onlineTotal.toFixed(3)},${offlineTotal.toFixed(3)},${grandTotal.toFixed(3)},${(onlineTotal / 1000).toFixed(3)},${(offlineTotal / 1000).toFixed(3)},${(grandTotal / 1000).toFixed(3)}\n`,
  );

  console.log("\nSaved offline log:", OFFLINE_CSV);
  console.log("Saved summary:", SUMMARY_CSV);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});