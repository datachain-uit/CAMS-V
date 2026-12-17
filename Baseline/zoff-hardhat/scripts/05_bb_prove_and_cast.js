"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const hre = require("hardhat");
const { ethers } = hre;
const { performance } = require("perf_hooks");

const BB_INDEX = 0;
const BATCH_SIZE = 10;
const LOOP = true; // true = tự lặp batch đến hết

const RPC_TRIES = 6;
const RPC_DELAY_MS = 1500;

// ===== TIMING CSV (ONLINE BB BATCH ON-CHAIN) =====
const DATA_DIR = path.resolve("data");
const BB_BATCH_CSV = path.join(DATA_DIR, "time_online_bb_batch_onchain.csv");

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
function hexU32ToDec(x) {
  if (typeof x === "string" && x.startsWith("0x")) return parseInt(x, 16);
  if (typeof x === "number") return x;
  if (typeof x === "string") return Number(x);
  return Number(x);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function retryRpc(
  fn,
  { tries = RPC_TRIES, delayMs = RPC_DELAY_MS } = {},
) {
  let lastErr;
  for (let i = 1; i <= tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const code = e?.code || e?.cause?.code;
      const msg = String(e?.message || "");

      const retryable =
        code === "UND_ERR_SOCKET" ||
        code === "ECONNRESET" ||
        code === "ETIMEDOUT" ||
        code === "EPIPE" ||
        msg.includes("EPIPE") ||
        msg.includes("other side closed") ||
        msg.includes("socket hang up") ||
        msg.includes("fetch failed");

      if (!retryable || i === tries) throw e;

      console.log(
        `[retryRpc] ${
          code || "RPC_ERR"
        } (${i}/${tries}) -> retry in ${delayMs}ms`,
      );
      await sleep(delayMs);
    }
  }
  throw lastErr;
}

function bbInputToAbiArray(bbInputArr) {
  if (!Array.isArray(bbInputArr) || bbInputArr.length < 22) {
    throw new Error(
      "data/bb_input.json format không đúng (cần array >= 22 phần tử).",
    );
  }
  const out = bbInputArr.slice();
  out[7] = out[7].map(hexU32ToDec).map((x) => String(x)); // voterId u32[N] -> string
  return out;
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    stdio: ["pipe", "inherit", "inherit"],
    ...opts,
  });
  if (r.error) throw r.error;
  if (r.status !== 0)
    throw new Error(`Command failed: ${cmd} ${args.join(" ")}`);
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

  run("docker", dockerArgs, input ? { input } : {});
}

function normalizeZokProof(proofJson) {
  const p = proofJson.proof ?? proofJson;
  if (!p.a || !p.b || !p.c) throw new Error("proof.json không có proof.a/b/c");

  const A = p.a.map((v) => bi(v));
  const B = p.b.map((row) => row.map((v) => bi(v)));
  const C = p.c.map((v) => bi(v));

  return {
    a: [A[0], A[1]],
    b: [
      [B[0][0], B[0][1]],
      [B[1][0], B[1][1]],
    ],
    c: [C[0], C[1]],
  };
}

function toU2(arr2, name) {
  if (!Array.isArray(arr2) || arr2.length !== 2) throw new Error(`Bad ${name}`);
  return [bi(arr2[0]), bi(arr2[1])];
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
  throw new Error(`Cannot read ${name} from contract`);
}

async function castVoteOnchainBB(proof, bbIndex = 0) {
  const election = readJson("data/election.json");
  const castBatches = readJson("data/cast_batches.json");

  const batch = castBatches?.batches?.[0];
  if (!batch) throw new Error("data/cast_batches.json không có batches[0]");
  if (!election.voteContainer)
    throw new Error("data/election.json thiếu voteContainer");

  await retryRpc(() => ethers.provider.getBlockNumber());

  const signers = await ethers.getSigners();
  const bbSigner = signers[3 + bbIndex] ?? signers[3] ?? signers[0];

  const Vote = await ethers.getContractFactory("VoteContainer", bbSigner);
  const vote = Vote.attach(election.voteContainer);

  const prevRoot = bi(batch.prevRoot);
  const nextRoot = bi(batch.nextRoot);

  const prevVoteR = toU2(batch.prevVoteR, "prevVoteR");
  const prevVoteC = toU2(batch.prevVoteC, "prevVoteC");
  const newVoteR = toU2(batch.newVoteR, "newVoteR");
  const newVoteC = toU2(batch.newVoteC, "newVoteC");

  try {
    const onRoot = await retryRpc(() => vote.merkleRoot());
    const onR = await retryRpc(() => readPointFromContract(vote, "R"));
    const onC = await retryRpc(() => readPointFromContract(vote, "C"));
    console.log("[on-chain] merkleRoot =", onRoot.toString());
    console.log("[on-chain] R =", [onR[0].toString(), onR[1].toString()]);
    console.log("[on-chain] C =", [onC[0].toString(), onC[1].toString()]);
  } catch (_) {}

  const tx = await retryRpc(() =>
    vote.castVote(
      [proof.a[0], proof.a[1]],
      [
        [proof.b[0][0], proof.b[0][1]],
        [proof.b[1][0], proof.b[1][1]],
      ],
      [proof.c[0], proof.c[1]],
      prevRoot,
      prevVoteR,
      prevVoteC,
      nextRoot,
      newVoteR,
      newVoteC,
      { gasLimit: 8_000_000 },
    ),
  );

  const rc = await retryRpc(() => tx.wait());
  console.log("CAST OK tx =", rc.hash);
  return rc;
}

async function proveAndCastOnce({
  projectRoot,
  zokDirHost,
  zokWorkdirInContainer,
  bbIndex,
  batchNo,
}) {
  const bbInputArr = readJson("data/bb_input.json");
  const abiArr = bbInputToAbiArray(bbInputArr);
  const abiStr = JSON.stringify(abiArr);

  const castBatches = readJson("data/cast_batches.json");
  const votesInBatch = Number(castBatches?.meta?.count ?? 0);

  const total0 = performance.now();

  console.log("[ZoKrates] compute-witness --abi --stdin");
  const w0 = performance.now();
  runZokrates(
    projectRoot,
    zokWorkdirInContainer,
    ["compute-witness", "--abi", "--stdin"],
    abiStr,
  );
  const w1 = performance.now();

  console.log("[ZoKrates] generate-proof");
  const p0 = performance.now();
  runZokrates(projectRoot, zokWorkdirInContainer, ["generate-proof"]);
  const p1 = performance.now();

  console.log("⏱ Proof generation time =", (p1 - w0) / 1000, "seconds");

  const proofPath = path.join(zokDirHost, "proof.json");
  if (!fs.existsSync(proofPath))
    throw new Error("ZoKrates không tạo ra proof.json");

  const proofJson = JSON.parse(fs.readFileSync(proofPath, "utf8"));
  const proof = normalizeZokProof(proofJson);

  if (!castBatches.batches?.[0])
    throw new Error("data/cast_batches.json thiếu batches[0]");

  castBatches.batches[0].proof = {
    a: proof.a.map((x) => x.toString()),
    b: proof.b.map((row) => row.map((x) => x.toString())),
    c: proof.c.map((x) => x.toString()),
  };
  writeJson("data/cast_batches.json", castBatches);
  console.log("Updated data/cast_batches.json with REAL proof");

  await retryRpc(() => ethers.provider.getBlockNumber());

  const c0 = performance.now();
  const rc = await castVoteOnchainBB(proof, bbIndex);
  const c1 = performance.now();

  const total1 = performance.now();

  // 4) timing CSV
  ensureDir(DATA_DIR);
  ensureCsv(
    BB_BATCH_CSV,
    "BatchNo,BBIndex,VotesInBatch,Witness(ms),Proof(ms),CastTx(ms),CastGas(Unit),Total(ms)\n",
  );

  appendCsv(
    BB_BATCH_CSV,
    `${batchNo ?? 0},${bbIndex},${votesInBatch},${w1 - w0},${p1 - p0},${
      c1 - c0
    },${rc?.gasUsed?.toString?.() ?? "0"},${total1 - total0}
`,
  );
}

function runBuildBatch(networkName) {
  // NOTE: Hardhat CLI does NOT accept a bare "--" param (HH305). Do not pass extra args.
  const args = [
    "hardhat",
    "run",
    "--network",
    networkName,
    "scripts/04_bb_build_batch_input.js",
  ];
  const r = spawnSync("npx", args, { stdio: "inherit" });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    throw new Error(
      `04_bb_build_batch_input.js failed (exit=${r.status}). Check logs above.`,
    );
  }
}

function findAbiSpec(zokDirHost) {
  const candidates = [
    "abi.json",
    "abi.spec.json",
    "abi-spec.json",
    "abi_spec.json",
    "abiSpec.json",
  ];
  for (const f of candidates) {
    const p = path.join(zokDirHost, f);
    if (fs.existsSync(p)) return f;
  }
  return null;
}

async function ensureZokratesReady(
  projectRoot,
  zokDirHost,
  zokWorkdirInContainer,
) {
  const zokFileDefault = "proofOfVoteBatch_test.zok";
  const zokFile = fs.existsSync(path.join(zokDirHost, zokFileDefault))
    ? zokFileDefault
    : fs.readdirSync(zokDirHost).find((f) => f.endsWith(".zok"));
  if (!zokFile)
    throw new Error("Không tìm thấy file .zok trong circuit/voteBatch");

  const outPath = path.join(zokDirHost, "out");
  const provingKeyPath = path.join(zokDirHost, "proving.key");

  if (!fs.existsSync(outPath)) {
    console.log("[ZoKrates] compile (try --abi first) file =", zokFile);
    try {
      runZokrates(projectRoot, zokWorkdirInContainer, [
        "compile",
        "--abi",
        "-i",
        zokFile,
      ]);
    } catch (e) {
      const abiSpec = findAbiSpec(zokDirHost);
      if (!abiSpec) throw e;
      console.log("[ZoKrates] compile fallback: --abi-spec", abiSpec);
      runZokrates(projectRoot, zokWorkdirInContainer, [
        "compile",
        "--abi-spec",
        abiSpec,
        "--input",
        zokFile,
      ]);
    }
  }

  if (!fs.existsSync(provingKeyPath)) {
    console.log("[ZoKrates] setup");
    runZokrates(projectRoot, zokWorkdirInContainer, ["setup"]);
  }
}

async function main() {
  const bbIndex = BB_INDEX;
  const batchSize = BATCH_SIZE;
  const loop = LOOP;

  if (!Number.isInteger(bbIndex) || bbIndex < 0)
    throw new Error(`Bad BB_INDEX=${BB_INDEX}`);
  if (!Number.isInteger(batchSize) || batchSize <= 0)
    throw new Error(`Bad BATCH_SIZE=${BATCH_SIZE}`);

  const projectRoot = process.cwd();
  const zokDirHost = path.join(projectRoot, "circuit", "voteBatch");
  const zokWorkdirInContainer = "/home/zokrates/code/circuit/voteBatch";
  const networkName = hre.network?.name ?? "hardhat";

  if (!fs.existsSync(zokDirHost))
    throw new Error("Không thấy folder circuit/voteBatch");

  await ensureZokratesReady(projectRoot, zokDirHost, zokWorkdirInContainer);

  if (!loop) {
    await proveAndCastOnce({
      projectRoot,
      zokDirHost,
      zokWorkdirInContainer,
      bbIndex,
      batchNo: 1,
    });
    return;
  }

  console.log(
    `Running LOOP mode: bbIndex=${bbIndex}, batchSize=${batchSize}, network=${networkName}`,
  );

  const statePath = path.resolve("data/bb_state.json");
  const bakPath = path.resolve("data/bb_state.json.bak");

  for (let iter = 1; iter < 10_000; iter++) {
    console.log(`\n========== BATCH #${iter} ==========`);

    if (fs.existsSync(statePath)) fs.copyFileSync(statePath, bakPath);

    runBuildBatch(networkName);

    const castBatches = readJson("data/cast_batches.json");
    const cnt = Number(castBatches?.meta?.count ?? 0);
    if (!cnt) {
      console.log("No more votes to process. Done.");
      if (fs.existsSync(bakPath)) fs.unlinkSync(bakPath);
      break;
    }

    try {
      await proveAndCastOnce({
        projectRoot,
        zokDirHost,
        zokWorkdirInContainer,
        bbIndex,
        batchNo: iter,
      });
      if (fs.existsSync(bakPath)) fs.unlinkSync(bakPath);
    } catch (e) {

      if (fs.existsSync(bakPath)) fs.copyFileSync(bakPath, statePath);
      throw e;
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
