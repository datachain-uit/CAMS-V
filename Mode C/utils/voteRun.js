"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { assessRun: assessValidationRun } = require("./tn3Validation");

const COLUMNS = [
  "attempt",
  "isWarmup",
  "status",
  "failedStage",
  "error",
  "gasUsed",
  "txHash",
  "blockNumber",
  "nullifier",
  "cid",
  "prepareMs",
  "encryptMs",
  "witnessMs",
  "proofGenerationMs",
  "uploadMs",
  "preacceptMs",
  "submitToReceiptMs",
  "endToEndMs",
  "acceptancePhaseMs",
  "elapsedMs",
  "approvalStatus",
  "timeToThresholdMs",
  "approvalElapsedMs",
  "trusteeDetails",
  "submittedSignatures",
  "calldataBytes",
];
const MAIN_TIMINGS = [
  "prepareMs",
  "uploadMs",
  "preacceptMs",
  "submitToReceiptMs",
  "endToEndMs",
  "acceptancePhaseMs",
];

function identifier(value, name) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value)) {
    throw new Error(
      `${name} must contain 1–80 letters, digits, underscores or hyphens`,
    );
  }
  return value;
}

function integer(value, fallback, name, minimum) {
  if (value === undefined) return fallback;
  if (
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < minimum
  ) {
    throw new Error(`${name} must be an integer >= ${minimum}`);
  }
  return Number(value);
}

function readRunOptions(env, defaultMeasured = 10) {
  return {
    sessionId: env.CAMS_SESSION_ID === undefined
      ? null : identifier(env.CAMS_SESSION_ID, "CAMS_SESSION_ID"),
    experimentId: identifier(
      env.CAMS_EXPERIMENT_ID ?? "MANUAL",
      "CAMS_EXPERIMENT_ID",
    ),
    scenarioId:
      env.CAMS_SCENARIO_ID === undefined
        ? null
        : identifier(env.CAMS_SCENARIO_ID, "CAMS_SCENARIO_ID"),
    runId: identifier(
      env.CAMS_RUN_ID ??
        `${new Date().toISOString().replace(/[-:.]/g, "")}_${crypto
          .randomUUID()
          .slice(0, 8)}`,
      "CAMS_RUN_ID",
    ),
    measuredBallots: integer(
      env.CAMS_MEASURED_BALLOTS,
      defaultMeasured,
      "CAMS_MEASURED_BALLOTS",
      1,
    ),
    warmupBallots: integer(
      env.CAMS_WARMUP_BALLOTS,
      1,
      "CAMS_WARMUP_BALLOTS",
      0,
    ),
    pipelineToken: env.CAMS_PIPELINE_TOKEN ?? null,
  };
}

function csvValue(value) {
  if (value === undefined || value === null) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function statistics(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  return {
    count: n,
    mean,
    median:
      n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2,
    p95: sorted[Math.ceil(0.95 * n) - 1],
    sd:
      n > 1
        ? Math.sqrt(sorted.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1))
        : null,
  };
}

function summarize(rows, expectedTally) {
  const accepted = rows.filter((r) => r.status === "ACCEPTED");
  const measured = rows.filter((r) => !r.isWarmup);
  const measuredAccepted = measured.filter((r) => r.status === "ACCEPTED");
  return {
    attempted: rows.length,
    accepted: accepted.length,
    failed: rows.length - accepted.length,
    measuredAttempts: measured.length,
    measuredAccepted: measuredAccepted.length,
    measuredFailed: measured.length - measuredAccepted.length,
    measuredSuccessRate: measured.length
      ? measuredAccepted.length / measured.length
      : null,
    timingsMs: Object.fromEntries(
      MAIN_TIMINGS.map((key) => [
        key,
        statistics(measuredAccepted.map((r) => r[key])),
      ]),
    ),
    approval: {
      statuses: measured.reduce((counts, row) => {
        const key = row.approvalStatus ?? "NOT_STARTED";
        counts[key] = (counts[key] ?? 0) + 1;
        return counts;
      }, {}),
      timeToThresholdMs: statistics(measured.map((row) => row.timeToThresholdMs)),
      approvalElapsedMs: statistics(measured.map((row) => row.approvalElapsedMs)),
    },
    submission: {
      submittedSignatures: statistics(measuredAccepted.map((row) => row.submittedSignatures)),
      calldataBytes: statistics(measuredAccepted.map((row) => row.calldataBytes)),
    },
    gasUsed: {
      firstAccepted: accepted[0]?.gasUsed ?? null,
      measured: statistics(
        measuredAccepted.map((r) =>
          r.gasUsed == null ? null : Number(r.gasUsed),
        ),
      ),
    },
    expectedTally: [...expectedTally],
  };
}

function writeJsonAtomic(file, value) {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
  });
  fs.renameSync(temporary, file);
}

function runDirectory(resultsRoot, options) {
  return path.join(
    resultsRoot,
    identifier(options.experimentId, "experimentId"),
    identifier(options.scenarioId, "scenarioId"),
    identifier(options.runId, "runId"),
  );
}

function reservePipeline(resultsRoot, options, config) {
  const directory = runDirectory(resultsRoot, options);
  fs.mkdirSync(path.dirname(directory), { recursive: true });
  try {
    fs.mkdirSync(directory);
  } catch (error) {
    if (error.code === "EEXIST")
      throw new Error(`Run already exists: ${directory}`);
    throw error;
  }
  const token = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  writeJsonAtomic(path.join(directory, "run.json"), {
    schemaVersion: 1,
    mode: "C",
    experimentId: options.experimentId,
    scenarioId: options.scenarioId,
    runId: options.runId,
    sessionId: options.sessionId ?? null,
    startedAt,
    finishedAt: null,
    status: "BUILDING",
    config,
    setup: { status: "PENDING" },
    pipeline: { owner: token, status: "RUNNING", stage: "build", startedAt },
  });
  return { directory, token };
}

function updatePipeline(directory, token, update) {
  const file = path.join(directory, "run.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!token || manifest.pipeline?.owner !== token)
    throw new Error("Invalid pipeline reservation");
  if (update.setup) manifest.setup = update.setup;
  if (update.stage) manifest.pipeline.stage = update.stage;
  if (update.ready) manifest.status = "READY_FOR_VOTE";
  if (update.finished && !update.error && manifest.voteStatus !== "COMPLETED") {
    throw new Error("Cannot complete pipeline without a completed vote run");
  }
  if (update.finished || update.error) {
    manifest.pipeline.status = update.error ? "FAILED" : "COMPLETED";
    manifest.pipeline.finishedAt = new Date().toISOString();
    manifest.status = update.error ? "FAILED" : "COMPLETED";
    manifest.finishedAt = manifest.pipeline.finishedAt;
    if (update.error) manifest.failureReason = update.error;
    delete manifest.pipeline.owner;
  }
  writeJsonAtomic(file, manifest);
  return manifest;
}

function createRun(resultsRoot, options, metadata) {
  const experimentId = identifier(options.experimentId, "experimentId");
  const scenarioId = identifier(options.scenarioId, "scenarioId");
  const runId = identifier(options.runId, "runId");
  const parent = path.join(resultsRoot, experimentId, scenarioId);
  const directory = path.join(parent, runId);
  fs.mkdirSync(parent, { recursive: true });
  let reserved = null;
  try {
    fs.mkdirSync(directory);
  } catch (error) {
    if (error.code === "EEXIST" && options.pipelineToken) {
      reserved = JSON.parse(
        fs.readFileSync(path.join(directory, "run.json"), "utf8"),
      );
      if (
        reserved.pipeline?.owner !== options.pipelineToken ||
        reserved.status !== "READY_FOR_VOTE" ||
        reserved.experimentId !== experimentId ||
        reserved.scenarioId !== scenarioId ||
        reserved.runId !== runId
      ) {
        throw new Error("Run is not reserved for this vote process");
      }
    } else if (error.code === "EEXIST") {
      throw new Error(
        `Run already exists; choose another CAMS_RUN_ID: ${directory}`,
      );
    } else throw error;
  }
  const manifestFile = path.join(directory, "run.json");
  const csvFile = path.join(directory, "ballots.csv");
  const rows = [];
  const expectedTally = Array(metadata.config.numCandidates).fill(0);
  let finished = false;
  const manifest = {
    schemaVersion: 1,
    mode: "C",
    experimentId,
    scenarioId,
    runId,
    sessionId: options.sessionId ?? null,
    startedAt: reserved?.startedAt ?? new Date().toISOString(),
    finishedAt: null,
    status: "RUNNING",
    ...metadata,
    setup: reserved?.setup ?? {
      status: "NOT_MEASURED",
      reason: "Vote-only run; circuit build was not timed",
    },
    ...(reserved ? { pipeline: reserved.pipeline } : {}),
    planned: {
      measuredBallots: options.measuredBallots,
      warmupBallots: options.warmupBallots,
    },
    summary: summarize(rows, expectedTally),
  };
  fs.writeFileSync(csvFile, COLUMNS.join(",") + "\n", { flag: "wx" });
  writeJsonAtomic(manifestFile, manifest);

  return {
    directory,
    record(row, choices = []) {
      if (finished) throw new Error("Run is already finalized");
      if (row.attempt !== rows.length + 1)
        throw new Error("Attempt IDs must be consecutive");
      const planned = options.measuredBallots + options.warmupBallots;
      if (
        row.attempt > planned ||
        row.isWarmup !== row.attempt <= options.warmupBallots
      ) {
        throw new Error(
          "Attempt does not match the planned sample/warm-up count",
        );
      }
      if (row.status === "ACCEPTED") {
        for (const key of MAIN_TIMINGS) {
          if (!Number.isFinite(row[key]) || row[key] < 0)
            throw new Error(`Missing accepted-ballot timing: ${key}`);
        }
        if (
          choices.length !== metadata.config.numSelections ||
          new Set(choices).size !== choices.length ||
          choices.some(
            (j) => !Number.isInteger(j) || j < 0 || j >= expectedTally.length,
          )
        ) {
          throw new Error("Invalid synthetic reference choices");
        }
      }
      fs.appendFileSync(
        csvFile,
        COLUMNS.map((key) => csvValue(row[key])).join(",") + "\n",
      );
      rows.push({ ...row });
      if (row.status === "ACCEPTED")
        for (const j of choices) expectedTally[j]++;
      manifest.summary = summarize(rows, expectedTally);
      writeJsonAtomic(manifestFile, manifest);
    },
    finish({ acceptedCountAfter = null, error = null, validationChecks = null } = {}) {
      if (finished) throw new Error("Run is already finalized");
      const planned = options.measuredBallots + options.warmupBallots;
      const countMatches =
        acceptedCountAfter !== null &&
        BigInt(acceptedCountAfter) -
          BigInt(metadata.chain.acceptedCountBefore) ===
          BigInt(manifest.summary.accepted);
      const validation = metadata.validation && validationChecks
        ? assessValidationRun(metadata.validation, rows, validationChecks) : null;
      if (metadata.validation) manifest.validation = { ...metadata.validation,
        summary: validation ?? { status: "FAIL", failureReason: "Missing TN3 validation checks" } };
      const outcomesMatch = metadata.validation ? validation?.status === "PASS" : manifest.summary.failed === 0;
      const valid =
        !error &&
        rows.length === planned &&
        outcomesMatch &&
        countMatches;
      manifest.status = valid ? (reserved ? "RUNNING" : "COMPLETED") : "FAILED";
      if (reserved) manifest.voteStatus = valid ? "COMPLETED" : "FAILED";
      manifest.finishedAt = new Date().toISOString();
      manifest.chain.acceptedCountAfter = acceptedCountAfter;
      manifest.failureReason =
        error ||
        (rows.length !== planned
          ? "Run stopped before all planned attempts"
          : metadata.validation && !outcomesMatch
          ? "TN3 validation expectations did not pass; inspect validation.csv"
          : manifest.summary.failed && !metadata.validation
          ? "One or more normal-workload ballots failed"
          : !countMatches
          ? "On-chain accepted count could not be reconciled"
          : null);
      writeJsonAtomic(manifestFile, manifest);
      finished = true;
      return manifest;
    },
  };
}

async function measureAttempt({
  attempt,
  isWarmup,
  prepare,
  upload,
  submit,
  clock = () => performance.now(),
}) {
  const row = Object.fromEntries(COLUMNS.map((key) => [key, null]));
  Object.assign(row, { attempt, isWarmup, status: "ERROR" });
  const detail = {};
  const submitTimings = {};
  const t0 = clock();
  let t1, t2, ended;
  let stage = "prepare";
  let packet;
  try {
    packet = await prepare(detail);
    t1 = clock();
    row.nullifier = String(packet.nullifier);
    stage = "upload";
    row.cid = await upload(packet);
    t2 = clock();
    stage = "preaccept";
    const result = await submit(packet, row.cid, submitTimings);
    ended = submitTimings.submitFinishedAt ?? clock();
    row.txHash = result.txHash ?? submitTimings.txHash ?? null;
    row.blockNumber = result.blockNumber ?? null;
    row.submittedSignatures = result.submittedSignatures ?? submitTimings.submittedSignatures ?? null;
    row.calldataBytes = result.calldataBytes ?? submitTimings.calldataBytes ?? null;
    if (result.code === 0) {
      if (
        !Number.isFinite(submitTimings.submitStartedAt) ||
        !Number.isFinite(submitTimings.submitFinishedAt)
      ) {
        throw new Error("Submitter did not provide submission timestamps");
      }
      row.status = "ACCEPTED";
      row.gasUsed = String(result.gasUsed);
    } else {
      row.status = "REJECTED";
      row.failedStage = "preaccept";
      row.error =
        result.reason ??
        (result.code === 2 ? "Nullifier already used" : "Acceptance rejected ballot");
    }
  } catch (error) {
    ended = submitTimings.submitFinishedAt ?? clock();
    row.failedStage = Number.isFinite(submitTimings.submitStartedAt)
      ? "submit"
      : stage;
    row.error = error.shortMessage ?? error.message ?? String(error);
    const receipt = error.receipt;
    row.status = receipt?.status === 0 ? "REVERTED" : "ERROR";
    row.txHash = receipt?.hash ?? submitTimings.txHash ?? null;
    row.blockNumber = receipt?.blockNumber ?? null;
    row.gasUsed = receipt?.gasUsed == null ? null : String(receipt.gasUsed);
    row.submittedSignatures = submitTimings.submittedSignatures ?? null;
    row.calldataBytes = submitTimings.calldataBytes ?? null;
  }
  const t3 = submitTimings.submitStartedAt;
  row.prepareMs = (t1 ?? ended) - t0;
  row.encryptMs = detail.encryptMs ?? null;
  row.witnessMs = detail.witnessMs ?? null;
  row.proofGenerationMs = detail.proofGenerationMs ?? null;
  if (t1 !== undefined) row.uploadMs = (t2 ?? ended) - t1;
  if (t2 !== undefined) row.preacceptMs = (t3 ?? ended) - t2;
  if (t3 !== undefined) row.submitToReceiptMs = ended - t3;
  row.elapsedMs = ended - t0;
  if (row.status === "ACCEPTED") {
    row.endToEndMs = row.elapsedMs;
    row.acceptancePhaseMs = ended - t2;
  }
  return { row, choices: row.status === "ACCEPTED" ? packet.choices : [] };
}

module.exports = {
  COLUMNS,
  readRunOptions,
  createRun,
  measureAttempt,
  statistics,
  reservePipeline,
  updatePipeline,
};
