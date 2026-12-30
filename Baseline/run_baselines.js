#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");
const {
  csv,
  json,
  stats,
  sha256,
  fingerprint,
  git,
  compilerProfile,
  Run,
} = require("./scripts/baselines/common");

const SYSTEMS = {
  sangraula: "zkp-voting4",
  emami: "zoff-hardhat",
  "emami-once": "zoff-hardhat",
  elsheikh: "zk-Evote-HTLP/63-bit/multi-approval",
};
const isEmami = (system) => system.startsWith("emami");
function parse(argv) {
  const o = {
    system: "all",
    sessions: 1,
    ballots: 10,
    registered: 1000,
    projectsRoot: __dirname,
    rpcUrl: "http://127.0.0.1:8545",
    output: path.join(__dirname, "data", "baselines"),
    seed: randomBytes(4).readUInt32LE(),
    dryRun: false,
  };
  const names = {
    "--system": "system",
    "--sessions": "sessions",
    "--ballots": "ballots",
    "--registered": "registered",
    "--projects-root": "projectsRoot",
    "--rpc-url": "rpcUrl",
    "--output": "output",
    "--seed": "seed",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--help") {
      o.help = true;
      return o;
    } else {
      assert(
        names[a] && argv[i + 1] && !argv[i + 1].startsWith("--"),
        "Unknown or missing argument: " + a,
      );
      o[names[a]] = argv[++i];
    }
  }
  assert(
    o.system === "all" || Object.hasOwn(SYSTEMS, o.system),
    "--system: all, " + Object.keys(SYSTEMS).join(", "),
  );
  for (const k of ["sessions", "ballots", "registered", "seed"]) {
    o[k] = Number(o[k]);
    assert(
      Number.isSafeInteger(o[k]) && o[k] >= (k === "seed" ? 0 : 1),
      "Invalid " + k,
    );
  }
  const chosen = o.system === "all" ? Object.keys(SYSTEMS) : [o.system];
  if (chosen.some(isEmami))
    assert.equal(
      o.ballots % 10,
      0,
      "Emami measured ballots must be a multiple of the native batch size 10",
    );
  for (const s of chosen) {
    const warmup = isEmami(s) ? 10 : 1;
    assert(
      o.ballots + warmup <= o.registered,
      "Registered credentials must cover measured + warm-up ballots for " + s,
    );
    assert(
      o.registered <=
        (s === "sangraula" ? 2 ** 20 : s === "elsheikh" ? 1023 : 1024),
      "Native circuit capacity exceeded for " + s,
    );
  }
  o.projectsRoot = path.resolve(o.projectsRoot);
  o.output = path.resolve(o.output);
  return o;
}
function makePlan(o) {
  let state = o.seed >>> 0;
  const random = () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const plan = [];
  for (let session = 1; session <= o.sessions; session++) {
    const order = o.system === "all" ? Object.keys(SYSTEMS) : [o.system];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const system of order) plan.push({ session, system });
  }
  return plan;
}
async function worker(configFile) {
  const config = JSON.parse(fs.readFileSync(configFile));
  const { options, system, session, dir, batchId, network } = config;
  const root = path.join(options.projectsRoot, SYSTEMS[system]);
  process.chdir(root);
  process.env.HARDHAT_CONFIG = path.join(root, "hardhat.config.js");
  process.env.HARDHAT_NETWORK = "localhost";
  const native = createRequire(path.join(root, "package.json"));
  const adapter = require("./scripts/baselines/" + system);
  const run = new Run(dir, {
    system,
    runId: path.basename(dir),
    batchId,
    session,
    registeredCredentials: options.registered,
    measuredBallots: options.ballots,
    warmupBallots: adapter.batchSize,
    candidates: 2,
    selections: 1,
    merkleDepth: adapter.depth,
    batchSize: adapter.batchSize,
    sourceRoot: root,
    sourceGit: git(root),
    host: {
      platform: os.platform(),
      release: os.release(),
      cpu: os.cpus()[0]?.model,
      totalMemoryBytes: os.totalmem(),
      node: process.version,
    },
  });
  const interrupted = (signal) => {
    run.fail(new Error("Interrupted by " + signal), "INTERRUPTED");
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);
  try {
    const sourceHashes = await fingerprint(root, adapter.inputs);
    const hre = native("hardhat");
    // Provider construction is lazy. Override the localhost URL before it is used.
    hre.config.networks.localhost.url = options.rpcUrl;
    hre.network.config.url = options.rpcUrl;
    await hre.run("compile");
    const compiler = await compilerProfile(hre, adapter.contract);
    const chainId = await hre.network.provider.send("eth_chainId");
    const client = await hre.network.provider.send("web3_clientVersion");
    const autoMine = await hre.network.provider.send("hardhat_getAutomine");
    assert.equal(
      autoMine,
      true,
      "Use the shared local automining Hardhat node",
    );
    const dependencies = Object.fromEntries(
      ["hardhat", "ethers", "snarkjs"].map((p) => {
        try {
          return [p, native(p + "/package.json").version];
        } catch {
          return [p, null];
        }
      }),
    );
    const artifact = await hre.artifacts.readArtifact(adapter.contract);
    run.save({
      sourceHashes,
      compiler,
      dependencies,
      networkExecution: network,
      chain: {
        rpcUrl: options.rpcUrl,
        chainId,
        client,
        automine: autoMine,
        receiptConfirmations: 1,
        deploymentBytecodeSha256: require("node:crypto")
          .createHash("sha256")
          .update(artifact.bytecode)
          .digest("hex"),
      },
    });
    const validation = await adapter.execute({
      hre,
      native,
      root,
      run,
      options,
    });
    assert.deepEqual(
      await fingerprint(root, adapter.inputs),
      sourceHashes,
      "Baseline source or proof artifacts changed during the run",
    );
    run.complete(validation);
    console.log(
      "COMPLETED: BVC=" +
        run.metadata.bvcGas.mean.toFixed(2) +
        " gas/ballot; OAL=" +
        run.metadata.oalMs.mean.toFixed(2) +
        " ms",
    );
    process.exit(0); // Native snarkjs worker threads otherwise keep the process alive.
  } catch (e) {
    run.fail(e);
    console.error(e.stack || e);
    process.exit(1);
  }
}
async function main(argv) {
  const o = parse(argv);
  if (o.help) {
    console.log(
      "node run_baselines.js [--system all|sangraula|emami|emami-once|elsheikh] [--sessions 5] [--ballots 100] [--registered 1000] [--rpc-url http://127.0.0.1:8545] [--seed N] [--dry-run]",
    );
    return;
  }
  const jobs = makePlan(o);
  for (const { system } of jobs)
    assert(
      fs.existsSync(path.join(o.projectsRoot, SYSTEMS[system], "package.json")),
      "Missing baseline: " + system,
    );
  console.log(
    "BASELINES: " +
      jobs.length +
      " jobs; " +
      o.sessions +
      " sessions; N=" +
      o.registered +
      "; " +
      o.ballots +
      " measured ballots/job; q=2, s=1.",
  );
  console.log(
    "Warm-up: Sangraula/ElSheikh 1 ballot; Emami 1 batch (10 ballots). Seed=" +
      o.seed,
  );
  if (o.dryRun) {
    for (const j of jobs)
      console.log("Session " + j.session + " / " + j.system);
    return;
  }
  let network = {
    rpc: o.rpcUrl,
    hardfork: "UNKNOWN",
    hardforkEvidence: "No launcher metadata supplied",
  };
  if (process.env.CAMS_NETWORK_FILE) {
    const declared = JSON.parse(
      fs.readFileSync(process.env.CAMS_NETWORK_FILE, "utf8"),
    );
    assert.equal(
      o.rpcUrl,
      declared.rpc,
      "Baseline RPC URL differs from launcher metadata",
    );
    const actual = await require("../utils/networkInfo").getNetworkInfo();
    assert(
      actual.instanceId && actual.instanceId === declared.instanceId,
      "Baseline node instance differs from launcher metadata",
    );
    network = declared;
  }
  const id =
    new Date().toISOString().replace(/[-:.]/g, "") +
    "_" +
    randomBytes(4).toString("hex");
  const dir = path.join(o.output, id);
  fs.mkdirSync(dir, { recursive: true });
  const log = (line) => {
    const message = "[" + new Date().toISOString() + "] " + line;
    console.log(message);
    fs.appendFileSync(path.join(dir, "batch.log"), message + "\n");
  };
  const runnerSources = [
    __filename,
    ...["common", ...Object.keys(SYSTEMS)].map((s) =>
      path.join(__dirname, "scripts/baselines/" + s + ".js"),
    ),
  ];
  const runnerHashes = Object.fromEntries(
    await Promise.all(
      runnerSources.map(async (f) => [
        path.relative(__dirname, f),
        await sha256(f),
      ]),
    ),
  );
  const batch = {
    schemaVersion: 1,
    batchId: id,
    status: "RUNNING",
    git: git(__dirname),
    network,
    startedAt: new Date().toISOString(),
    options: o,
    runnerHashes,
    jobs: jobs.map((j, i) => ({
      ...j,
      status: "PENDING",
      runId: "S" + String(j.session).padStart(2, "0") + "_" + id.slice(-8),
      index: i + 1,
    })),
  };
  const saveBatch = () => json(path.join(dir, "batch.json"), batch);
  saveBatch();
  log("Results: " + dir);
  const runColumns = [
    "system",
    "session",
    "runId",
    "status",
    "measuredBallots",
    "measuredTransactions",
    "bvcMeanGas",
    "bvcSampleSdGas",
    "oalMeanMs",
    "oalSampleSdMs",
    "oalMedianMs",
    "oalP95Ms",
  ];
  fs.writeFileSync(path.join(dir, "runs.csv"), csv(runColumns));
  const completed = [];
  let active;
  const onInterrupt = () => {
    batch.status = "INTERRUPTED";
    batch.finishedAt = new Date().toISOString();
    saveBatch();
    active?.kill("SIGINT");
  };
  process.once("SIGINT", onInterrupt);
  process.once("SIGTERM", onInterrupt);
  try {
    for (const job of batch.jobs) {
      assert.equal(batch.status, "RUNNING", "Batch interrupted");
      for (const f of runnerSources)
        assert.equal(
          await sha256(f),
          runnerHashes[path.relative(__dirname, f)],
          "Measurement runner changed during the batch",
        );
      const parent = path.join(dir, job.system);
      fs.mkdirSync(parent, { recursive: true });
      const runDir = path.join(parent, job.runId);
      const configFile = path.join(
        os.tmpdir(),
        "camsv-baseline-job-" + id + "-" + job.index + ".json",
      );
      json(configFile, {
        options: o,
        system: job.system,
        session: job.session,
        dir: runDir,
        batchId: id,
        network,
      });
      job.status = "RUNNING";
      saveBatch();
      log(
        "START " +
          job.index +
          "/" +
          jobs.length +
          " / Session " +
          job.session +
          " / " +
          job.system,
      );
      const fd = fs.openSync(path.join(parent, job.runId + ".log"), "wx");
      let code;
      const start = Date.now();
      try {
        code = await new Promise((resolve, reject) => {
          active = spawn(
            process.execPath,
            [__filename, "--worker", configFile],
            { stdio: ["ignore", fd, fd], env: process.env },
          );
          active.once("error", reject);
          active.once("exit", (c) => resolve(c));
        });
      } finally {
        active = null;
        fs.closeSync(fd);
        fs.rmSync(configFile, { force: true });
      }
      const runFile = path.join(runDir, "run.json");
      const r = fs.existsSync(runFile)
        ? JSON.parse(fs.readFileSync(runFile))
        : {};
      job.status =
        code === 0 && r.status === "COMPLETED" ? "COMPLETED" : "FAILED";
      job.durationSeconds = (Date.now() - start) / 1000;
      saveBatch();
      const row = {
        system: job.system,
        session: job.session,
        runId: job.runId,
        status: job.status,
        measuredBallots: r.measuredAccepted,
        measuredTransactions: r.measuredTransactions,
        bvcMeanGas: r.bvcGas?.mean,
        bvcSampleSdGas: r.bvcGas?.sampleSd,
        oalMeanMs: r.oalMs?.mean,
        oalSampleSdMs: r.oalMs?.sampleSd,
        oalMedianMs: r.oalMs?.median,
        oalP95Ms: r.oalMs?.p95,
      };
      fs.appendFileSync(
        path.join(dir, "runs.csv"),
        csv(runColumns.map((k) => row[k])),
      );
      if (job.status !== "COMPLETED")
        throw new Error(
          job.system +
            " failed. Inspect " +
            path.join(parent, job.runId + ".log"),
        );
      completed.push(row);
      log(
        "DONE " +
          job.index +
          "/" +
          jobs.length +
          " / " +
          job.system +
          " (" +
          job.durationSeconds.toFixed(1) +
          "s); BVC=" +
          row.bvcMeanGas.toFixed(2) +
          "; OAL=" +
          row.oalMeanMs.toFixed(2) +
          " ms",
      );
    }
    const summaryColumns = [
      "system",
      "completedSessions",
      "measuredBallots",
      "bvcMeanGas",
      "bvcBetweenSessionSdGas",
      "oalMeanMs",
      "oalBetweenSessionSdMs",
      "oalMeanOfRunMediansMs",
      "oalMeanOfRunP95Ms",
    ];
    const lines = [csv(summaryColumns)];
    for (const system of [...new Set(completed.map((r) => r.system))]) {
      const rows = completed.filter((r) => r.system === system);
      const gas = stats(rows.map((r) => r.bvcMeanGas)),
        latency = stats(rows.map((r) => r.oalMeanMs));
      const row = {
        system,
        completedSessions: rows.length,
        measuredBallots: rows.reduce((s, r) => s + r.measuredBallots, 0),
        bvcMeanGas: gas.mean,
        bvcBetweenSessionSdGas: gas.sampleSd,
        oalMeanMs: latency.mean,
        oalBetweenSessionSdMs: latency.sampleSd,
        oalMeanOfRunMediansMs: stats(rows.map((r) => r.oalMedianMs)).mean,
        oalMeanOfRunP95Ms: stats(rows.map((r) => r.oalP95Ms)).mean,
      };
      lines.push(csv(summaryColumns.map((k) => row[k])));
    }
    fs.writeFileSync(path.join(dir, "summary.csv"), lines.join(""));
    batch.status = "COMPLETED";
    batch.finishedAt = new Date().toISOString();
    saveBatch();
    log(
      "FINISHED: " +
        jobs.length +
        "/" +
        jobs.length +
        " completed. Summary: " +
        path.join(dir, "summary.csv"),
    );
  } catch (e) {
    if (batch.status !== "INTERRUPTED") batch.status = "FAILED";
    batch.error = e.message;
    batch.finishedAt = new Date().toISOString();
    saveBatch();
    throw e;
  } finally {
    try {
      const result = require("../utils/collectResults").collect(dir);
      for (const folder of result.made)
        console.log("Combined results: " + folder);
    } catch (error) {
      console.error(
        "Original results retained; combined collection failed: " +
          error.message,
      );
    }
  }
}
if (require.main === module) {
  (process.argv[2] === "--worker"
    ? worker(process.argv[3])
    : main(process.argv.slice(2))
  ).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
module.exports = { parse, makePlan };
