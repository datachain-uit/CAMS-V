"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { makeJobs, getGitInfo } = require("../run_experiments");
const {
  createWorkspace,
  assertSnapshotUnchanged,
} = require("./experimentWorkspace");
const { SETUP_COLUMNS } = require("../Mode C/utils/circuitSetup");
const { hasSetupMetrics } = require("./circuitBuildState");

function plan(args, batchId) {
  let scenario = null;
  const groups = [];
  let dryRun = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--tn1") groups.push("TN1");
    else if (args[i] === "--tn2") groups.push("TN2");
    else if (args[i] === "--dry-run") dryRun = true;
    else if (args[i] === "--scenario" && args[i + 1]) scenario = args[++i];
    else
      throw new Error(
        "Usage: node utils/prebuildCircuits.js [--tn1|--tn2] [--scenario ID] [--dry-run]",
      );
  }
  const jobs = makeJobs(
    batchId,
    groups.length ? [...new Set(groups)] : ["TN1", "TN2"],
    scenario,
    { sessions: 1, seed: "circuit-prebuild" },
  );
  if (!jobs.length) throw new Error("No matching circuit configurations");
  return { jobs, dryRun };
}

function main(args = process.argv.slice(2)) {
  const root = path.resolve(__dirname, "..");
  const batchId =
    new Date().toISOString().replace(/[-:.]/g, "") +
    "_" +
    crypto.randomBytes(4).toString("hex");
  const { jobs, dryRun } = plan(args, batchId);
  console.log(
    `Circuit cache: ${jobs.length} configurations; TN1/TN2; no deployments or ballots.`,
  );
  if (dryRun) {
    for (const job of jobs)
      console.log(
        `Mode ${job.mode} / ${job.experimentId} / ${job.scenario.id}: ${job.prepareArgs.slice(1).join(" ")}`,
      );
    return;
  }
  const ptau = path.join(
    root,
    "Mode B/circuits/powersOfTau28_hez_final_17.ptau",
  );
  if (!fs.existsSync(ptau)) throw new Error("Missing PTAU: " + ptau);
  for (const mode of new Set(jobs.map((job) => job.mode)))
    if (!fs.existsSync(path.join(root, `Mode ${mode}/node_modules`)))
      throw new Error("Missing dependencies: Mode " + mode);
  const directory = path.join(root, "data/batches/PREBUILD", batchId);
  fs.mkdirSync(directory, { recursive: true });
  const logFile = path.join(directory, "build.log");
  const log = fs.openSync(logFile, "wx");
  const catalog = {
    batchId,
    scope: "CIRCUIT_SETUP_ONLY",
    status: "BUILDING",
    jobs: [],
    builds: [],
  };
  const measurements = new Map();
  const persist = () => {
    catalog.builds = [...measurements.values()];
    fs.writeFileSync(
      path.join(directory, "setup_catalog.json"),
      JSON.stringify(catalog, null, 2) + "\n",
    );
    const columns = ["build_key", "generation", "built_at", ...SETUP_COLUMNS];
    const rows = catalog.builds.map((entry) => [
      entry.buildKey,
      entry.generation,
      entry.builtAt,
      ...SETUP_COLUMNS.map((column) => entry.metrics[column]),
    ]);
    fs.writeFileSync(
      path.join(directory, "circuit_setup_metrics.csv"),
      columns.join(",") +
        "\n" +
        rows.map((row) => row.join(",")).join("\n") +
        (rows.length ? "\n" : ""),
    );
  };
  console.log("Setup results: " + directory);
  console.log("Full build log: " + logFile);
  try {
    // No voter inputs are needed for setup. All preparation edits stay here.
    const snapshot = createWorkspace(root, directory, [], getGitInfo());
    for (const mode of new Set(jobs.map((job) => job.mode))) {
      const working = path.join(snapshot.workspaceRoot, "Mode " + mode);
      fs.mkdirSync(path.join(working, "data"), { recursive: true });
      fs.symlinkSync(
        path.join(root, `Mode ${mode}/node_modules`),
        path.join(working, "node_modules"),
        "dir",
      );
    }
    persist();
    const command = (cwd, argv, env) => {
      const result = spawnSync(process.execPath, argv, {
        cwd,
        env,
        stdio: ["ignore", log, log],
      });
      if (result.error) throw result.error;
      if (result.status !== 0)
        throw new Error(
          `${argv[0]} exited ${result.status ?? result.signal}; see ${logFile}`,
        );
    };
    for (const [i, job] of jobs.entries()) {
      assertSnapshotUnchanged(snapshot);
      const cwd = path.join(snapshot.workspaceRoot, "Mode " + job.mode);
      const context = {
        mode: job.mode,
        experimentId: job.experimentId,
        scenario: job.scenario,
      };
      console.log(
        `START ${i + 1}/${jobs.length} Mode ${job.mode} / ${job.scenario.id}`,
      );
      const env = {
        ...process.env,
        PTAU: ptau,
        CAMS_SOURCE_PROVENANCE: snapshot.provenanceFile,
        CAMS_CIRCUIT_CACHE_DIR: path.join(root, "data/circuit-cache"),
        CAMS_REUSE_CIRCUITS: "1",
        CAMS_REQUIRE_SETUP_METRICS: "1",
      };
      command(cwd, job.prepareArgs, env);
      const { reservePipeline } = require(path.join(cwd, "utils/voteRun"));
      const reservation = reservePipeline(
        path.join(directory, "setups", job.mode),
        {
          experimentId: job.experimentId,
          scenarioId: job.scenario.id,
          runId: job.runId,
        },
        { ...job.scenario, source: snapshot.provenance },
      );
      const record = {
        ...context,
        run: path.relative(root, path.join(reservation.directory, "run.json")),
        status: "BUILDING",
      };
      catalog.jobs.push(record);
      persist();
      command(
        cwd,
        [
          "scripts/circom.js",
          "VoteProofCombined",
          "PartialDecryption",
          "TallyValidity",
        ],
        {
          ...env,
          CAMS_SETUP_RUN_DIR: reservation.directory,
          CAMS_PIPELINE_TOKEN: reservation.token,
        },
      );
      const file = path.join(reservation.directory, "run.json");
      const manifest = JSON.parse(fs.readFileSync(file));
      if (
        !["COMPLETED", "REUSED", "PARTIALLY_MEASURED"].includes(
          manifest.setup?.status,
        )
      )
        throw new Error("Incomplete setup: " + file);
      const state = JSON.parse(
        fs.readFileSync(path.join(cwd, "data/circuit_build_state.json")),
      );
      for (const name of Object.keys(manifest.setup.artifacts)) {
        const entry = state[name];
        if (!hasSetupMetrics(entry, name))
          throw new Error("Missing setup measurements: " + name);
        let measurement = measurements.get(entry.identity.key);
        if (!measurement) {
          measurement = {
            buildKey: entry.identity.key,
            generation: entry.generation,
            builtAt: entry.builtAt,
            metrics: entry.metrics,
            artifacts: entry.artifacts,
            sourceRun: entry.sourceRun,
            cacheEvidence: `data/circuit-cache/${entry.identity.key}/${entry.generation}/build.json`,
            contexts: [],
          };
          measurements.set(entry.identity.key, measurement);
        }
        measurement.contexts.push(context);
      }
      manifest.scope = "CIRCUIT_SETUP_ONLY";
      manifest.status = "COMPLETED";
      manifest.finishedAt = new Date().toISOString();
      manifest.pipeline.status = "COMPLETED";
      manifest.pipeline.finishedAt = manifest.finishedAt;
      delete manifest.pipeline.owner;
      fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
      record.status = "COMPLETED";
      const reused = Object.keys(manifest.setup.reused).length;
      console.log(
        `DONE ${i + 1}/${jobs.length} Mode ${job.mode} / ${job.scenario.id}: ${3 - reused} built, ${reused} reused`,
      );
      persist();
    }
    catalog.status = "COMPLETED";
    console.log(
      `Saved ${measurements.size} distinct circuit builds with measurements. No ballots were run.`,
    );
  } catch (error) {
    catalog.status = "FAILED";
    catalog.error = error.message;
    throw error;
  } finally {
    persist();
    fs.closeSync(log);
  }
  return { directory, catalog };
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error("Prebuild failed: " + error.message);
    process.exitCode = 1;
  }
}

module.exports = { plan, main };
