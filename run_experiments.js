"use strict";

// node run_experiments.js                          TN1, then TN2
// node run_experiments.js --tn1                    A/B/C comparison
// node run_experiments.js --tn1 --scenario N100K   Only the three N100K jobs
// node run_experiments.js --tn2                    Only the Mode C threshold sweep
// node run_experiments.js --tn3                    Small Mode C robustness validation
// Add --dry-run to preview without mutations or experiments.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const {
  CASES: TN3_CASES,
  DEFAULTS: TN3_DEFAULTS,
  makePlan: makeTN3Plan,
} = require("./Mode C/utils/tn3Validation");

const ROOT = __dirname;
const PTAU = path.join(ROOT, "Mode B/circuits/powersOfTau28_hez_final_17.ptau");
const MODES = ["A", "B", "C"];
const SCENARIOS = [
  { id: "BASE", n: 1000, q: 2, s: 1 },
  { id: "N10K", n: 10000, q: 2, s: 1 },
  { id: "N100K", n: 100000, q: 2, s: 1 },
  { id: "Q4", n: 1000, q: 4, s: 1 },
  { id: "Q10S1", n: 1000, q: 10, s: 1 },
  { id: "Q10S2", n: 1000, q: 10, s: 2 },
];
const THRESHOLDS = [
  { id: "C23", t: 2, u: 3 },
  { id: "C25", t: 2, u: 5 },
  { id: "C35", t: 3, u: 5 },
  { id: "C37", t: 3, u: 7 },
  { id: "C47", t: 4, u: 7 },
].map((scenario) => ({ ...scenario, n: 1000, q: 2, s: 1 }));
const MEASURED_BALLOTS = 100;
const WARMUP_BALLOTS = 1;

function makeJobs(batchId, groups = ["TN1"], filter = null) {
  const specs = [];
  if (groups.includes("TN1"))
    for (const mode of MODES)
      for (const scenario of SCENARIOS)
        specs.push({ mode, scenario, experimentId: "TN1" });
  if (groups.includes("TN2"))
    for (const scenario of THRESHOLDS)
      specs.push({ mode: "C", scenario, experimentId: "TN2" });
  if (groups.includes("TN3")) {
    for (const quorum of [
      { id: "C23", t: 2, u: 3 },
      { id: "C47", t: 4, u: 7 },
    ])
      for (const item of TN3_CASES)
        specs.push({
          mode: "C",
          experimentId: "TN3",
          scenario: {
            id: quorum.id + "_" + item.id,
            n: 1000,
            q: 2,
            s: 1,
            t: quorum.t,
            u: quorum.u,
          },
          validation: makeTN3Plan(
            { ...TN3_DEFAULTS, caseId: item.id },
            quorum.t,
            quorum.u,
          ),
        });
  }
  return specs
    .filter((job) => !filter || job.scenario.id === filter)
    .map((job) => ({
      ...job,
      cwd: path.join(ROOT, "Mode " + job.mode),
      runId: batchId + "_" + job.mode,
      prepareArgs: [
        "scripts/prepare.js",
        String(job.scenario.n),
        String(job.scenario.q),
        String(job.scenario.s),
        ...(job.mode === "C"
          ? [String(job.scenario.u ?? 3), String(job.scenario.t ?? 2)]
          : []),
      ],
      pipelineArgs: [
        "scripts/run_all.js",
        "localhost",
        ...(["TN2", "TN3"].includes(job.experimentId)
          ? ["--reuse-circuits", "--acceptance-only"]
          : []),
        ...(job.experimentId === "TN3" ? ["--tn3"] : []),
      ],
    }));
}

function parseOptions(args) {
  let dryRun = false,
    group = null,
    filter = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dry-run") dryRun = true;
    else if (["--tn1", "--tn2", "--tn3"].includes(args[i])) {
      const next = args[i].slice(2).toUpperCase();
      if (group && group !== next)
        throw new Error(
          "Choose one of --tn1, --tn2, --tn3; no group flag runs TN1 then TN2",
        );
      group = next;
    } else if (args[i] === "--scenario" && args[i + 1]) filter = args[++i];
    else
      throw new Error(
        "Usage: node run_experiments.js [--tn1 | --tn2 | --tn3] [--scenario ID] [--dry-run]",
      );
  }
  return { dryRun, groups: group ? [group] : ["TN1", "TN2"], filter };
}

function checkInputs(jobs) {
  if (!jobs.length) throw new Error("No scenarios matched the selection");
  if (!fs.existsSync(PTAU))
    throw new Error("Missing power-17 ceremony file: " + PTAU);
  for (const job of jobs) {
    for (const file of [
      "scripts/prepare.js",
      "scripts/run_all.js",
      `data/voter_data_for_db_${job.scenario.n}.json`,
      `data/voter_secrets_for_script_${job.scenario.n}.json`,
    ])
      if (!fs.existsSync(path.join(job.cwd, file)))
        throw new Error("Missing input: " + path.join(job.cwd, file));
  }
  const { readApprovalProfile } = require("./Mode C/utils/approvalProfile");
  const { behaviorFor } = require("./Mode C/test/vote_modules/collector");
  for (const u of new Set(
    jobs.filter((job) => job.mode === "C").map((job) => job.scenario.u ?? 3),
  )) {
    const profile = readApprovalProfile(path.join(ROOT, "Mode C"), u);
    for (let id = 1; id <= u; id++) {
      const effective = behaviorFor(profile, id, 0);
      if (
        effective.behavior !== "NORMAL" ||
        effective.delayMs !== 0 ||
        effective.jitterMs !== 0
      )
        throw new Error(
          "The base/warm-up profile must be NORMAL without delay/jitter; TN3 supplies its own per-attempt faults",
        );
    }
  }
}

const csv = (value) =>
  value == null
    ? ""
    : /[",\r\n]/.test(String(value))
      ? '"' + String(value).replace(/"/g, '""') + '"'
      : String(value);
const SUMMARY_COLUMNS = [
  "scenario",
  "t",
  "u",
  "status",
  "source",
  "runId",
  "measuredAttempts",
  "measuredAccepted",
  "successRate",
  "gasMean",
  "gasSD",
  "gasP95",
  "thresholdMedianMs",
  "thresholdP95Ms",
  "acceptanceMedianMs",
  "acceptanceP95Ms",
  "oalMedianMs",
  "oalP95Ms",
  "signaturesMean",
  "calldataMeanBytes",
  "manifestPath",
  "manifestSha256",
];
function summaryRow(job, manifest, file, reused) {
  const summary = manifest?.summary ?? {},
    timings = summary.timingsMs ?? {},
    submission = summary.submission ?? {};
  return [
    job.scenario.id,
    job.scenario.t,
    job.scenario.u,
    manifest?.status ?? "FAILED",
    reused ? "REUSED_TN1" : "FRESH",
    manifest?.runId,
    summary.measuredAttempts,
    summary.measuredAccepted,
    summary.measuredSuccessRate,
    summary.gasUsed?.measured?.mean,
    summary.gasUsed?.measured?.sd,
    summary.gasUsed?.measured?.p95,
    summary.approval?.timeToThresholdMs?.median,
    summary.approval?.timeToThresholdMs?.p95,
    timings.acceptancePhaseMs?.median,
    timings.acceptancePhaseMs?.p95,
    timings.endToEndMs?.median,
    timings.endToEndMs?.p95,
    submission.submittedSignatures?.mean,
    submission.calldataBytes?.mean,
    path.relative(ROOT, file),
    fs.existsSync(file)
      ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
      : null,
  ];
}

function validateResult(job, manifest) {
  const summary = manifest.summary ?? {};
  if (job.experimentId === "TN3") {
    const plan = job.validation;
    const expectedAccepted =
      1 +
      Array.from(
        { length: plan.measuredAttempts },
        (_, i) =>
          require("./Mode C/utils/tn3Validation").stepFor(plan, i)
            .expectedAccepted,
      ).filter(Boolean).length;
    if (
      manifest.status !== "COMPLETED" ||
      manifest.voteStatus !== "COMPLETED" ||
      manifest.scope !== "BALLOT_ACCEPTANCE" ||
      !["COMPLETED", "REUSED", "PARTIALLY_MEASURED"].includes(
        manifest.setup?.status,
      ) ||
      manifest.planned?.measuredBallots !== plan.measuredAttempts ||
      manifest.planned?.warmupBallots !== 1 ||
      summary.measuredAttempts !== plan.measuredAttempts ||
      summary.accepted !== expectedAccepted ||
      summary.attempted !== plan.measuredAttempts + 1 ||
      summary.measuredAccepted !== expectedAccepted - 1 ||
      summary.failed !== plan.measuredAttempts + 1 - expectedAccepted ||
      Object.keys(plan).some(
        (key) => manifest.validation?.[key] !== plan[key],
      ) ||
      manifest.validation?.caseId !== plan.caseId ||
      manifest.validation.threshold !== plan.threshold ||
      manifest.validation.totalTrustees !== plan.totalTrustees ||
      manifest.validation.summary?.status !== "PASS" ||
      manifest.validation.summary.checked !== plan.measuredAttempts ||
      manifest.validation.summary.passed !== plan.measuredAttempts ||
      manifest.validation.summary.failed !== 0 ||
      !manifest.validation.summary.warmupPassed
    )
      throw new Error(
        "TN3 did not pass all expected-outcome and on-chain validation checks",
      );
    return;
  }
  if (
    manifest.status !== "COMPLETED" ||
    manifest.voteStatus !== "COMPLETED" ||
    !["COMPLETED", "REUSED", "PARTIALLY_MEASURED"].includes(
      manifest.setup?.status,
    ) ||
    summary.measuredAttempts !== MEASURED_BALLOTS ||
    summary.measuredAccepted !== MEASURED_BALLOTS ||
    summary.accepted !== MEASURED_BALLOTS + WARMUP_BALLOTS ||
    summary.failed !== 0
  )
    throw new Error(
      "Pipeline result is incomplete or has an unexpected ballot count",
    );
  if (
    job.experimentId === "TN2" &&
    (manifest.scope !== "BALLOT_ACCEPTANCE" ||
      summary.submission?.submittedSignatures?.count !== MEASURED_BALLOTS ||
      summary.submission?.submittedSignatures?.mean !== job.scenario.t ||
      summary.submission?.calldataBytes?.count !== MEASURED_BALLOTS)
  )
    throw new Error(
      "TN2 requires acceptance-only results with actual signature/calldata measurements",
    );
}

const TN3_SUMMARY_COLUMNS = [
  "scenario",
  "caseId",
  "t",
  "u",
  "status",
  "checkStatus",
  "trials",
  "checks",
  "passed",
  "failed",
  "observedMeasuredAccepted",
  "observedMeasuredNonAccepted",
  "deadlineMs",
  "slowDelayMs",
  "manifestPath",
  "manifestSha256",
];
function validationSummaryRow(job, manifest, file) {
  const checks = manifest?.validation?.summary ?? {},
    summary = manifest?.summary ?? {};
  return [
    job.scenario.id,
    job.validation.caseId,
    job.scenario.t,
    job.scenario.u,
    manifest?.status ?? "FAILED",
    checks.status ?? "FAIL",
    job.validation.trials,
    checks.checked,
    checks.passed,
    checks.failed,
    summary.measuredAccepted,
    summary.measuredAttempts == null
      ? null
      : summary.measuredAttempts - summary.measuredAccepted,
    job.validation.deadlineMs,
    job.validation.slowDelayMs,
    path.relative(ROOT, file),
    fs.existsSync(file)
      ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
      : null,
  ];
}

function main(args = process.argv.slice(2), execute = spawnSync) {
  const options = parseOptions(args);
  const batchId =
    new Date().toISOString().replace(/[-:.]/g, "") +
    "_" +
    crypto.randomUUID().slice(0, 8);
  const jobs = makeJobs(batchId, options.groups, options.filter);
  checkInputs(jobs);
  const groupLabel = [...new Set(jobs.map((job) => job.experimentId))].join(
    "_",
  );
  console.log(
    jobs[0].experimentId === "TN3"
      ? `${groupLabel}: ${jobs.length} validation cases; 3 trials/case; NORMAL warm-up. ${jobs.reduce((n, job) => n + job.validation.measuredAttempts, 0)} observed ballot attempts total.`
      : `${groupLabel}: ${jobs.length} cells; 100 measured + 1 warm-up/job.`,
  );
  console.log("Shared PTAU: " + PTAU);
  if (options.dryRun) {
    for (const job of jobs)
      console.log(
        `${job.experimentId} / Mode ${job.mode} / ${job.scenario.id}: node ${job.prepareArgs.join(" ")} → node ${job.pipelineArgs.join(" ")}${job.scenario.id === "C23" ? " (reuse TN1 BASE/C only if manifest/artifacts match)" : ""}${job.validation ? `; checks=${job.validation.measuredAttempts}, deadline=${job.validation.deadlineMs}ms, slow=${job.validation.slowDelayMs}ms, jitter=0` : ""}`,
      );
    return { failed: 0 };
  }
  const directory = path.join(ROOT, "data/batches", groupLabel, batchId);
  fs.mkdirSync(directory, { recursive: true });
  const logFile = path.join(directory, "batch.log"),
    log = fs.openSync(logFile, "wx");
  const isTN3 = jobs[0].experimentId === "TN3";
  const summaryFile = path.join(
    directory,
    isTN3 ? "tn3_summary.csv" : "tn2_summary.csv",
  );
  if (isTN3 || jobs.some((job) => job.experimentId === "TN2"))
    fs.writeFileSync(
      summaryFile,
      (isTN3 ? TN3_SUMMARY_COLUMNS : SUMMARY_COLUMNS).join(",") + "\n",
      {
        flag: "wx",
      },
    );
  const report = (message) => {
    const line = `[${new Date().toISOString()}] ${message}`;
    console.log(line);
    fs.writeSync(log, line + "\n");
  };
  let failed = 0;
  try {
    report("Batch log: " + logFile);
    for (const [index, job] of jobs.entries()) {
      const label = `${index + 1}/${jobs.length} ${job.experimentId} / Mode ${job.mode} / ${job.scenario.id}`;
      const results = path.join(
        job.cwd,
        "data/experiments",
        job.experimentId,
        job.scenario.id,
        job.runId,
      );
      let manifestFile = path.join(results, "run.json"),
        manifest = null,
        reused = false;
      const env = {
        ...process.env,
        CAMS_EXPERIMENT_ID: job.experimentId,
        CAMS_SCENARIO_ID: job.scenario.id,
        CAMS_RUN_ID: job.runId,
        CAMS_MEASURED_BALLOTS: String(
          job.validation?.measuredAttempts ?? MEASURED_BALLOTS,
        ),
        CAMS_WARMUP_BALLOTS: String(WARMUP_BALLOTS),
        PTAU,
      };
      for (const name of [
        "CAMS_PIPELINE_TOKEN",
        "CAMS_SETUP_RUN_DIR",
        "CAMS_PIPELINE_SCOPE",
        "CAMS_REUSE_CIRCUITS",
        "CAMS_TN3_CONFIG",
        "CIRCUITS_DIR",
        "BUILD_DIR",
        "CONTRACTS_DIR",
      ])
        delete env[name];
      if (job.validation) env.CAMS_TN3_CONFIG = JSON.stringify(job.validation);
      const run = (commandArgs) => {
        fs.writeSync(log, `\n[${job.cwd}] node ${commandArgs.join(" ")}\n`);
        const result = execute(process.execPath, commandArgs, {
          cwd: job.cwd,
          env,
          stdio: ["ignore", log, log],
        });
        if (result.error) throw result.error;
        if (result.status !== 0)
          throw new Error(
            `${commandArgs[0]} exited ${result.status ?? result.signal ?? "without status"}`,
          );
      };
      report("START " + label);
      try {
        run(job.prepareArgs);
        if (job.experimentId === "TN2" && job.scenario.id === "C23") {
          const version = execute("circom", ["--version"], {
            cwd: job.cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          });
          if (version.error) throw version.error;
          if (version.status !== 0)
            throw new Error("Cannot read Circom version");
          const { findBaseline } = require("./Mode C/utils/tn2Baseline");
          const baseline = findBaseline(job.cwd, {
            measured: MEASURED_BALLOTS,
            warmup: WARMUP_BALLOTS,
            ptauSha256: crypto
              .createHash("sha256")
              .update(fs.readFileSync(PTAU))
              .digest("hex"),
            circom: version.stdout.trim(),
          });
          if (baseline) {
            reused = true;
            manifestFile = baseline.file;
            manifest = baseline.manifest;
            report("REUSED " + label + " — " + baseline.file);
          } else
            report(
              "C23: no identical eligible TN1 manifest/current artifacts; running a fresh baseline.",
            );
        }
        if (!reused) {
          run(job.pipelineArgs);
          manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
          if (
            job.validation &&
            !fs.existsSync(path.join(results, "validation.csv"))
          )
            throw new Error("TN3 validation.csv is missing");
          validateResult(job, manifest);
          report("DONE " + label + " — " + results);
        }
      } catch (error) {
        failed++;
        report("FAILED " + label + ": " + error.message);
        report("Inspect batch.log and partial results, if created: " + results);
        if (fs.existsSync(manifestFile))
          manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
        if (manifest)
          manifest = {
            ...manifest,
            status: manifest.status === "COMPLETED" ? "INVALID" : "FAILED",
          };
      }
      if (job.experimentId === "TN2")
        fs.appendFileSync(
          summaryFile,
          summaryRow(job, manifest, manifestFile, reused).map(csv).join(",") +
            "\n",
        );
      if (job.experimentId === "TN3")
        fs.appendFileSync(
          summaryFile,
          validationSummaryRow(job, manifest, manifestFile).map(csv).join(",") +
            "\n",
        );
    }
    report(
      `FINISHED: ${jobs.length - failed}/${jobs.length} completed; ${failed} failed.`,
    );
    report("Batch log: " + logFile);
    if (jobs.some((job) => job.experimentId === "TN2"))
      report("TN2 summary: " + summaryFile);
    if (isTN3) report("TN3 validation summary: " + summaryFile);
  } finally {
    fs.closeSync(log);
  }
  return { failed, logFile, summaryFile };
}

if (require.main === module) {
  try {
    process.exitCode = main().failed ? 1 : 0;
  } catch (error) {
    console.error("Experiment batch failed:", error.message);
    process.exitCode = 1;
  }
}
module.exports = {
  main,
  makeJobs,
  parseOptions,
  validateResult,
  summaryRow,
  validationSummaryRow,
};
