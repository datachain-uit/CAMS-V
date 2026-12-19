#!/usr/bin/env node
"use strict";

// Acceptance-only experiments on Sepolia, using an isolated copy of the
// existing local implementation. No testnet transactions run in dry-run mode.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");
const { createWorkspace } = require("../utils/experimentWorkspace");
const ROOT = path.resolve(__dirname, "..");

function parseArgs(args) {
  const options = {
    modes: ["A", "B", "C"],
    sessions: 1,
    ballots: 5,
    warmup: 1,
    dryRun: false,
  };
  while (args.length) {
    const flag = args.shift();
    if (flag === "--dry-run") options.dryRun = true;
    else if (
      ["--modes", "--sessions", "--ballots", "--warmup"].includes(flag)
    ) {
      const value = args.shift();
      if (value === undefined || value.startsWith("--"))
        throw new Error(`Missing value for ${flag}`);
      if (flag === "--modes") options.modes = value.toUpperCase().split(",");
      else options[flag.slice(2)] = Number(value);
    } else throw new Error(`Unknown argument: ${flag}`);
  }
  if (
    !options.modes.length ||
    new Set(options.modes).size !== options.modes.length ||
    options.modes.some((x) => !["A", "B", "C"].includes(x))
  )
    throw new Error("--modes must be a comma-separated selection of A,B,C");
  for (const key of ["sessions", "ballots", "warmup"]) {
    if (
      !Number.isSafeInteger(options[key]) ||
      options[key] < (key === "warmup" ? 0 : 1)
    )
      throw new Error(`Invalid --${key}`);
  }
  if (options.ballots + options.warmup > 1000)
    throw new Error("BASE has at most 1000 prepared voters");
  return options;
}

function normalizePrivateKey(value) {
  const key = value.trim();
  return /^[0-9a-fA-F]{64}$/.test(key) ? `0x${key}` : key;
}

function loadEnv() {
  const file = path.join(__dirname, ".env");
  if (!fs.existsSync(file))
    throw new Error(
      "Missing Sepolia/.env; copy .env.example and configure it locally",
    );
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match =
      /^(SEPOLIA_RPC_URL|SEPOLIA_PRIVATE_KEYS)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) throw new Error("Invalid entry in Sepolia/.env");
    let value = match[2];
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    )
      value = value.slice(1, -1);
    process.env[match[1]] = value;
  }
  const url = process.env.SEPOLIA_RPC_URL || "";
  if (!/^https?:\/\//i.test(url))
    throw new Error("Configure an HTTP(S) Sepolia RPC URL");
  const keys = (process.env.SEPOLIA_PRIVATE_KEYS || "")
    .split(",")
    .map(normalizePrivateKey);
  if (
    keys.length < 5 ||
    keys.some((x) => !/^0x[0-9a-fA-F]{64}$/.test(x)) ||
    new Set(keys.map((x) => x.toLowerCase())).size !== keys.length
  )
    throw new Error("Provide at least five distinct 32-byte test private keys");
  process.env.SEPOLIA_PRIVATE_KEYS = keys.join(",");
}

function replaceOnce(file, before, after) {
  const source = fs.readFileSync(file, "utf8");
  if (
    !source.includes(before) ||
    source.indexOf(before) !== source.lastIndexOf(before)
  )
    throw new Error(`Unexpected runner structure: ${file}`);
  fs.writeFileSync(file, source.replace(before, after));
}

function configureWorkspace(snapshot, modes, directory) {
  for (const mode of modes) {
    const root = path.join(snapshot.workspaceRoot, `Mode ${mode}`);
    // The common workspace helper normally points results into Mode X. Keep
    // both workspace and results under Sepolia instead.
    fs.unlinkSync(path.join(root, "data/experiments"));
    const results = path.join(directory, "results", `Mode ${mode}`);
    fs.mkdirSync(results, { recursive: true });
    fs.symlinkSync(results, path.join(root, "data/experiments"), "dir");
    const config = path.join(root, "hardhat.config.js");
    // Mode C's existing scripts expect trustees at indices 1..3 and the
    // aggregator at index 4. Map the user-facing CA, aggregator, trustee order
    // inside the isolated Hardhat workspace without changing local scripts.
    const accounts = mode === "C"
      ? "[keys[0], ...keys.slice(2, 5), keys[1], ...keys.slice(5)]"
      : "keys";
    fs.appendFileSync(
      config,
      `\n{ const keys = process.env.SEPOLIA_PRIVATE_KEYS.split(",");\nmodule.exports.defaultNetwork = "sepolia";\nmodule.exports.networks.sepolia = { url: process.env.SEPOLIA_RPC_URL, chainId: 11155111, accounts: ${accounts}, timeout: 1000000 }; }\n`,
    );
    const runner = path.join(root, "scripts/run_all.js");
    if (mode === "C") {
      // Sepolia cannot advance time. Leave the election active until its real deadline.
      replaceOnce(
        runner,
        "if (ACCEPTANCE_ONLY || SECURITY_VALIDATION) {",
        "if (SECURITY_VALIDATION) {",
      );
    } else {
      replaceOnce(
        runner,
        ": (SYSTEM_SCRIPTS);",
        ": (SYSTEM_SCRIPTS.slice(0, 2));",
      );
    }
  }
}

async function preflight() {
  const { ethers } = require(path.join(ROOT, "Mode A/node_modules/ethers"));
  let addresses;
  try {
    addresses = process.env.SEPOLIA_PRIVATE_KEYS.split(",").map(
      (key) => new ethers.Wallet(key).address,
    );
  } catch (_) {
    throw new Error("At least one test private key is invalid");
  }
  const provider = new ethers.JsonRpcProvider(process.env.SEPOLIA_RPC_URL);
  try {
    const network = await provider.getNetwork();
    if (network.chainId !== 11155111n)
      throw new Error("RPC is not Sepolia (chain ID 11155111)");
    const address = addresses[0];
    const balance = await provider.getBalance(address);
    if (balance === 0n)
      throw new Error("The deployer account has no Sepolia ETH");
    console.log(
      `Sepolia chain verified. Deployer: ${address}; balance: ${ethers.formatEther(balance)} ETH`,
    );
  } catch (error) {
    // RPC endpoint URLs may contain credentials; do not echo provider errors.
    if (/RPC is not Sepolia|no Sepolia ETH/.test(error.message)) throw error;
    throw new Error(
      "Unable to connect to the Sepolia RPC. Check the endpoint and network access.",
    );
  } finally {
    provider.destroy();
  }
  try {
    const response = await fetch("http://127.0.0.1:5001/api/v0/version", {
      method: "POST",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error("unavailable");
  } catch (_) {
    throw new Error(
      "Local IPFS API unavailable at 127.0.0.1:5001; start IPFS before running",
    );
  }
}

function run(command, args, cwd, env, fd) {
  fs.writeSync(fd, `\n$ ${command} ${args.join(" ")}\n`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: ["ignore", fd, fd],
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `${args[0]} exited ${result.status ?? "without status"}; inspect batch.log`,
    );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  console.log(
    `Sepolia BASE N=1000 q=2 s=1, C(2/3), CA relay: ${options.sessions} session(s), ${options.ballots} measured + ${options.warmup} warm-up per mode.`,
  );
  if (options.dryRun) {
    console.log(
      `Plan: ${options.modes.join(" → ")}; acceptance only; no transactions.`,
    );
    return;
  }
  loadEnv();
  await preflight();
  const ptau = path.join(
    ROOT,
    "Mode B/circuits/powersOfTau28_hez_final_17.ptau",
  );
  if (!fs.existsSync(ptau)) throw new Error("Missing shared PTAU file");
  const git = {
    commit: execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim(),
    dirty: Boolean(
      execFileSync(
        "git",
        [
          "status",
          "--porcelain",
          "--",
          ":(top)",
          ":(top,exclude)data/results",
        ],
        {
          cwd: ROOT,
          encoding: "utf8",
        },
      ).trim(),
    ),
  };
  const id = `${new Date().toISOString().replace(/[-:.]/g, "")}_${crypto.randomBytes(4).toString("hex")}`;
  const directory = path.join(__dirname, "results", id);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const jobs = options.modes.map((mode) => ({ mode, scenario: { n: 1000 } }));
  const snapshot = createWorkspace(ROOT, directory, jobs, git);
  configureWorkspace(snapshot, options.modes, directory);
  const fd = fs.openSync(path.join(directory, "batch.log"), "a", 0o600);
  const outcomes = [];
  const save = () =>
    fs.writeFileSync(
      path.join(directory, "outcomes.json"),
      JSON.stringify({ id, options, git, outcomes }, null, 2) + "\n",
      { mode: 0o600 },
    );
  console.log(`Results: ${directory}`);
  try {
    for (let session = 1; session <= options.sessions; session++) {
      const order = [...options.modes];
      for (let i = order.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      for (const mode of order) {
        const cwd = path.join(snapshot.workspaceRoot, `Mode ${mode}`);
        const runId = `${id}_S${session}_${mode}`;
        const env = {
          ...process.env,
          HARDHAT_NETWORK: "sepolia",
          CAMS_EXPERIMENT_ID: "SEPOLIA",
          CAMS_SCENARIO_ID: "BASE",
          CAMS_RUN_ID: runId,
          CAMS_SESSION_ID: `${id}_S${session}`,
          CAMS_SOURCE_PROVENANCE: snapshot.provenanceFile,
          CAMS_CIRCUIT_CACHE_DIR: path.join(ROOT, "data/circuit-cache"),
          CAMS_MEASURED_BALLOTS: String(options.ballots),
          CAMS_WARMUP_BALLOTS: String(options.warmup),
          PTAU: ptau,
          CAMS_PIPELINE_SCOPE: "BALLOT_ACCEPTANCE",
          CAMS_SUBMISSION_MODE: "relay",
          CAMS_ELECTION_DURATION_SECONDS: String(7 * 24 * 3600),
        };
        for (const key of [
          "CAMS_PIPELINE_TOKEN",
          "CAMS_SETUP_RUN_DIR",
          "CAMS_TN3_CONFIG",
          "CAMS_SECURITY_CONFIG",
          "CAMS_LOCAL_ADVANCE_TIME",
          "CIRCUITS_DIR",
          "BUILD_DIR",
          "CONTRACTS_DIR",
        ])
          delete env[key];
        console.log(`START session ${session} / Mode ${mode}`);
        try {
          run(
            process.execPath,
            [
              "scripts/prepare.js",
              "1000",
              "2",
              "1",
              ...(mode === "C" ? ["3", "2"] : []),
            ],
            cwd,
            env,
            fd,
          );
          run(
            process.execPath,
            [
              "scripts/run_all.js",
              "sepolia",
              "--reuse-circuits",
              ...(mode === "C" ? ["--acceptance-only"] : []),
            ],
            cwd,
            env,
            fd,
          );
          const resultPath = path.join(
            directory,
            "results",
            `Mode ${mode}`,
            "SEPOLIA",
            "BASE",
            runId,
          );
          const manifest = JSON.parse(
            fs.readFileSync(path.join(resultPath, "run.json"), "utf8"),
          );
          if (manifest.status !== "COMPLETED")
            throw new Error(
              `Run status is ${manifest.status}; inspect results`,
            );
          outcomes.push({
            session,
            mode,
            runId,
            status: "COMPLETED",
            results: path.relative(directory, resultPath),
          });
          console.log(`DONE session ${session} / Mode ${mode}`);
        } catch (error) {
          outcomes.push({
            session,
            mode,
            runId,
            status: "FAILED",
            error: error.message,
          });
          save();
          throw error; // Avoid continuing costly transactions after a failure.
        }
        save();
      }
    }
  } finally {
    fs.closeSync(fd);
    try {
      if (fs.existsSync(path.join(directory, "outcomes.json"))) {
        const result = require("../utils/collectResults").collect(directory);
        for (const folder of result.made) console.log("Combined results: " + folder);
      }
    } catch (error) {
      console.error("Original results retained; combined collection failed: " + error.message);
    }
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error(`Sepolia run failed: ${error.message}`);
    process.exitCode = 1;
  });
module.exports = { parseArgs, configureWorkspace, normalizePrivateKey };
