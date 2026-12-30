"use strict";

// node run_experiments.js
// node run_experiments.js --e1
// node run_experiments.js --e2
// node run_experiments.js --e3
// node run_experiments.js --e3-all
// node run_experiments.js --e3-security
// node run_experiments.js --e1 --scenario BASE
// node run_experiments.js --e1 --sessions 5 --ballots 100
// node run_experiments.js --e1 --sessions 1 --ballots 5 --scenario BASE
// node run_experiments.js --seed review2 --dry-run
// node run_experiments.js --e1 --sessions 1 --ballots 5 --scenario BASE --allow-dirty

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const {
  createWorkspace,
  assertSnapshotUnchanged,
} = require("./utils/experimentWorkspace");

const {
  CASES: TN3_CASES,
  DEFAULTS: TN3_DEFAULTS,
  makePlan: makeTN3Plan,
} = require("./Mode C/utils/tn3Validation");

const security = require("./utils/tn3/tn3Security");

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
].map((scenario) => ({
  ...scenario,
  n: 1000,
  q: 2,
  s: 1,
}));

// Mode C ballots that the voter submits without the CA. They run in vote.js,
// like E1, so their gas and OAL can be compared with the relayed ballots.
const DIRECT_SUBMISSION = {
  mode: "C",
  session: 1,
  experimentId: "E3_DIRECT",
  submissionMode: "direct",
  ballots: 20,
  scenario: { id: "C_DIRECT_NO_CA", n: 1000, q: 2, s: 1, t: 2, u: 3 },
};

const SESSIONS = 5;
const MEASURED_BALLOTS = 100;
const WARMUP_BALLOTS = 1;

function shuffle(items, seed) {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j =
      crypto
        .createHash("sha256")
        .update(`${seed}:${i}`)
        .digest()
        .readUInt32BE(0) %
      (i + 1);

    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

function makeJobs(batchId, groups = ["E1"], filter = null, options = {}) {
  const {
    sessions = SESSIONS,
    ballots = MEASURED_BALLOTS,
    seed = batchId,
    rebuildCircuits = false,
  } = options;

  const specs = [];

  if (groups.includes("E1")) {
    for (let session = 1; session <= sessions; session++) {
      const scenarios = shuffle(SCENARIOS, `${seed}:E1:${session}`);

      for (const scenario of scenarios) {
        const modes = shuffle(MODES, `${seed}:E1:${session}:${scenario.id}`);

        for (const mode of modes) {
          specs.push({
            mode,
            scenario,
            session,
            experimentId: "E1",
          });
        }
      }
    }
  }

  if (groups.includes("E2")) {
    for (let session = 1; session <= sessions; session++) {
      const thresholds = shuffle(THRESHOLDS, `${seed}:E2:${session}`);

      for (const scenario of thresholds) {
        specs.push({
          mode: "C",
          scenario,
          session,
          experimentId: "E2",
        });
      }
    }
  }

  if (groups.includes("E3")) {
    for (const quorum of [
      { id: "C23", t: 2, u: 3 },
      { id: "C47", t: 4, u: 7 },
    ]) {
      for (const item of TN3_CASES) {
        specs.push({
          mode: "C",
          session: 1,
          experimentId: "E3",

          scenario: {
            id: quorum.id + "_" + item.id,
            n: 1000,
            q: 2,
            s: 1,
            t: quorum.t,
            u: quorum.u,
          },

          validation: makeTN3Plan(
            {
              ...TN3_DEFAULTS,
              caseId: item.id,
            },
            quorum.t,
            quorum.u,
          ),
        });
      }
    }
  }

  if (groups.includes("E3_SECURITY")) {
    for (const item of [...security.CASES, ...security.ADDITIONAL_CASES]) {
      const plan = security.makePlan(item.id);
      specs.push({
        mode: item.mode,
        session: 1,
        experimentId: "E3_SECURITY",
        scenario: { id: item.id, n: 1000, q: 2, s: 1, t: plan.t, u: plan.u },
        securityValidation: plan,
      });
    }
    specs.push(DIRECT_SUBMISSION);
  }

  return specs
    .filter((job) => !filter || job.scenario.id === filter)
    .map((job) => {
      const session = job.session ?? 1;

      const sessionTag = "S" + String(session).padStart(2, "0");

      const sessionId = `${batchId}_${job.experimentId}_${sessionTag}`;

      return {
        ...job,

        cwd: path.join(ROOT, "Mode " + job.mode),

        session,
        sessionId,

        measuredBallots:
          job.securityValidation?.measuredAttempts ??
          job.validation?.measuredAttempts ??
          job.ballots ??
          ballots,

        runId: `${sessionId}_${job.scenario.id}_${job.mode}`,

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

          ...(rebuildCircuits ? [] : ["--reuse-circuits"]),

          ...(["E2", "E3", "E3_DIRECT"].includes(job.experimentId)
            ? ["--acceptance-only"]
            : []),

          ...(job.experimentId === "E3" ? ["--e3"] : []),
          ...(job.securityValidation ? ["--e3-security"] : []),
        ],
      };
    });
}

function parseOptions(args) {
  let dryRun = false;
  let group = null;
  let filter = null;
  let sessions = SESSIONS;
  let ballots = MEASURED_BALLOTS;
  let seed = null;
  let allowDirty = false;
  let rebuildCircuits = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--allow-dirty") {
      allowDirty = true;
    } else if (arg === "--rebuild-circuits") {
      rebuildCircuits = true;
    } else if (["--sessions", "--ballots"].includes(arg)) {
      const value = Number(args[++i]);

      if (!Number.isSafeInteger(value) || value < 1) {
        throw new Error(`${arg} requires a positive integer`);
      }

      if (arg === "--sessions") {
        sessions = value;
      } else {
        ballots = value;
      }
    } else if (arg === "--seed" && args[i + 1]) {
      seed = args[++i];
    } else if (["--e1", "--e2", "--e3", "--e3-all", "--e3-security"].includes(arg)) {
      const next = arg.slice(2).toUpperCase().replace(/-/g, "_");

      if (group && group !== next) {
        throw new Error(
          "Choose only one of --e1, --e2, --e3, --e3-all, --e3-security",
        );
      }

      group = next;
    } else if (arg === "--scenario" && args[i + 1]) {
      filter = args[++i];
    } else {
      throw new Error(
        "Usage: node run_experiments.js " +
          "[--e1 | --e2 | --e3 | --e3-all | --e3-security] " +
          "[--scenario ID] " +
          "[--sessions N] " +
          "[--ballots N] " +
          "[--seed TEXT] " +
          "[--allow-dirty] " +
          "[--rebuild-circuits] " +
          "[--dry-run]",
      );
    }
  }

  return {
    dryRun,
    groups: group === "E3_ALL" ? ["E3", "E3_SECURITY"] : group ? [group] : ["E1", "E2"],
    filter,
    sessions,
    ballots,
    seed,
    allowDirty,
    rebuildCircuits,
  };
}

function getGitInfo() {
  const commitResult = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  });

  if (commitResult.error || commitResult.status !== 0) {
    throw new Error("Cannot read Git commit");
  }

  const statusResult = spawnSync(
    "git",
    [
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--",
      ":(top)",
      ":(top,exclude)data/results",
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
    },
  );

  if (statusResult.error || statusResult.status !== 0) {
    throw new Error("Cannot read Git status");
  }

  return {
    commit: commitResult.stdout.trim(),
    dirty: statusResult.stdout.trim().length > 0,
    changes: statusResult.stdout.trim(),
  };
}

function assertCleanTree(expectedCommit = null, allowDirty = false) {
  const git = getGitInfo();

  if (git.dirty && !allowDirty) {
    throw new Error(
      "Working tree is dirty.\n" +
        "Commit source changes before final measurements, or use --allow-dirty for a development run.\n" +
        git.changes,
    );
  }

  if (expectedCommit && git.commit !== expectedCommit) {
    throw new Error("Git commit changed during the experiment batch.");
  }

  return git;
}

function checkInputs(jobs) {
  if (!jobs.length) {
    throw new Error("No scenarios matched the selection");
  }

  if (!fs.existsSync(PTAU)) {
    throw new Error("Missing power-17 ceremony file: " + PTAU);
  }

  for (const job of jobs) {
    if (job.measuredBallots + WARMUP_BALLOTS > job.scenario.n) {
      throw new Error(`Too many ballots for ${job.scenario.id}`);
    }

    for (const file of [
      "scripts/prepare.js",
      "scripts/run_all.js",
      `data/voter_data_for_db_${job.scenario.n}.json`,
      `data/voter_secrets_for_script_${job.scenario.n}.json`,
    ]) {
      const fullPath = path.join(job.cwd, file);

      if (!fs.existsSync(fullPath)) {
        throw new Error("Missing input: " + fullPath);
      }
    }
  }

  const { readApprovalProfile } = require("./Mode C/utils/approvalProfile");

  const { behaviorFor } = require("./Mode C/test/vote_modules/collector");

  const trusteeCounts = new Set(
    jobs.filter((job) => job.mode === "C").map((job) => job.scenario.u ?? 3),
  );

  for (const u of trusteeCounts) {
    const profile = readApprovalProfile(path.join(ROOT, "Mode C"), u);

    for (let id = 1; id <= u; id++) {
      const effective = behaviorFor(profile, id, 0);

      if (
        effective.behavior !== "NORMAL" ||
        effective.delayMs !== 0 ||
        effective.jitterMs !== 0
      ) {
        throw new Error(
          "The base/warm-up profile must be NORMAL " +
            "without delay/jitter; E3 supplies its " +
            "own per-attempt faults",
        );
      }
    }
  }
}

function sha256File(file) {
  if (!fs.existsSync(file)) {
    return null;
  }

  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function readManifest(file) {
  if (!fs.existsSync(file)) {
    return null;
  }

  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const csv = (value) =>
  value == null
    ? ""
    : /[",\r\n]/.test(String(value))
      ? '"' + String(value).replace(/"/g, '""') + '"'
      : String(value);

const SUMMARY_COLUMNS = [
  "experimentId",
  "scenario",
  "mode",
  "session",
  "sessionId",
  "n",
  "q",
  "s",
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
  "oalMeanMs",
  "oalMedianMs",
  "oalP95Ms",
  "signaturesMean",
  "calldataMeanBytes",
  "manifestPath",
  "manifestSha256",
];

function summaryRow(job, manifest, file, reused = false) {
  const summary = manifest?.summary ?? {};
  const timings = summary.timingsMs ?? {};
  const submission = summary.submission ?? {};

  return [
    job.experimentId,
    job.scenario.id,
    job.mode,
    job.session,
    job.sessionId,

    job.scenario.n,
    job.scenario.q,
    job.scenario.s,

    job.mode === "C" ? (job.scenario.t ?? 2) : null,

    job.mode === "C" ? (job.scenario.u ?? 3) : null,

    manifest?.status ?? "FAILED",

    reused ? "REUSED_E1" : "FRESH",

    manifest?.runId ?? job.runId,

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

    timings.endToEndMs?.mean,
    timings.endToEndMs?.median,
    timings.endToEndMs?.p95,

    submission.submittedSignatures?.mean,
    submission.calldataBytes?.mean,

    path.relative(ROOT, file),
    sha256File(file),
  ];
}

function validateResult(job, manifest) {
  if (!manifest) {
    throw new Error("Missing run.json manifest");
  }

  if (job.securityValidation) {
    security.validateResult(job.securityValidation, manifest);
    return;
  }

  const summary = manifest.summary ?? {};

  if (job.experimentId === "E3") {
    const plan = job.validation;

    const expectedAccepted =
      1 +
      Array.from(
        {
          length: plan.measuredAttempts,
        },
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
    ) {
      throw new Error(
        "E3 did not pass all expected-outcome " +
          "and on-chain validation checks",
      );
    }

    return;
  }

  const measured = job.measuredBallots ?? MEASURED_BALLOTS;

  if (
    manifest.status !== "COMPLETED" ||
    manifest.voteStatus !== "COMPLETED" ||
    !["COMPLETED", "REUSED", "PARTIALLY_MEASURED"].includes(
      manifest.setup?.status,
    ) ||
    summary.measuredAttempts !== measured ||
    summary.measuredAccepted !== measured ||
    summary.accepted !== measured + WARMUP_BALLOTS ||
    summary.failed !== 0
  ) {
    throw new Error(
      "Pipeline result is incomplete or " + "has an unexpected ballot count",
    );
  }

  if (
    job.submissionMode &&
    (manifest.config?.submissionMode !== job.submissionMode ||
      summary.submission?.submittedSignatures?.mean !== job.scenario.t)
  ) {
    throw new Error("Ballots were not submitted through the direct path");
  }

  if (
    job.experimentId === "E2" &&
    (manifest.scope !== "BALLOT_ACCEPTANCE" ||
      summary.submission?.submittedSignatures?.count !== measured ||
      summary.submission?.submittedSignatures?.mean !== job.scenario.t ||
      summary.submission?.calldataBytes?.count !== measured)
  ) {
    throw new Error(
      "E2 requires acceptance-only results " +
        "with actual signature/calldata measurements",
    );
  }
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
  const checks = manifest?.validation?.summary ?? {};

  const summary = manifest?.summary ?? {};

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
    sha256File(file),
  ];
}

function buildBlockSummary(outcomes, plannedJobs = outcomes) {
  const blocks = new Map();
  const blockKey = (outcome) =>
    outcome.experimentId === "E2"
      ? outcome.sessionId
      : `${outcome.sessionId}_${outcome.scenario?.id ?? outcome.scenario}`;
  for (const job of plannedJobs) {
    const key = blockKey(job);
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(job);
  }
  const observed = new Map();
  for (const outcome of outcomes) observed.set(outcome.runId, outcome);

  return [...blocks].map(([blockId, planned]) => {
    const members = planned
      .map((job) => observed.get(job.runId))
      .filter(Boolean);
    const failedJobs = members.filter(
      (item) => item.status !== "COMPLETED",
    ).length;
    const completed = members.length === planned.length && failedJobs === 0;
    return {
      blockId,
      experimentId: planned[0].experimentId,
      session: planned[0].session,
      status: failedJobs ? "INVALID" : completed ? "COMPLETED" : "PENDING",
      jobs: planned.length,
      completedJobs: members.filter((item) => item.status === "COMPLETED")
        .length,
      failedJobs,
      runIds: planned.map((item) => item.runId),
    };
  });
}

/*
  A batch uses a private working copy because prepare/build rewrite tracked
  circuit parameters, test constants, deployment addresses and verifiers.
  The original checkout remains available for editing while the frozen source
  and its hashes identify the exact version used throughout this batch.
*/

function main(args = process.argv.slice(2), execute = spawnSync) {
  const options = parseOptions(args);

  const batchId =
    new Date().toISOString().replace(/[-:.]/g, "") +
    "_" +
    crypto.randomUUID().slice(0, 8);

  const seed = options.seed ?? batchId;

  const jobs = makeJobs(batchId, options.groups, options.filter, {
    ...options,
    seed,
  });

  if (!jobs.length) {
    throw new Error("No scenarios matched the selection");
  }

  for (const job of jobs) {
    if (job.measuredBallots + WARMUP_BALLOTS > job.scenario.n) {
      throw new Error(`Too many ballots for ${job.scenario.id}`);
    }
  }

  const groups = [...new Set(jobs.map((job) => job.experimentId))];
  const isE3 = groups.every((group) => group.startsWith("E3"));
  const groupLabel = isE3 && groups.length > 1 ? "E3" : groups.join("_");

  const totalMeasured = jobs.reduce((sum, job) => sum + job.measuredBallots, 0);

  const totalWarmup = jobs.length * WARMUP_BALLOTS;

  console.log(
    `${groupLabel}: ${jobs.length} jobs; ` +
      `${isE3 ? 1 : options.sessions} session(s); ` +
      `${totalMeasured} ${isE3 ? "functional checks" : "measured"} + ${totalWarmup} ${isE3 ? "control" : "warm-up"} attempts.`,
  );

  if (options.dryRun) {
    for (const [index, job] of jobs.entries()) {
      console.log(
        `[${index + 1}/${jobs.length}] ` +
          `${job.experimentId} / ` +
          `Session ${job.session} / ` +
          `${job.scenario.id} / ` +
          `Mode ${job.mode} / ` +
          `${job.measuredBallots} + ` +
          `${WARMUP_BALLOTS} warm-up`,
      );

      console.log("  node " + job.prepareArgs.join(" "));

      console.log("  node " + job.pipelineArgs.join(" "));

      if (job.securityValidation) {
        console.log(
          `  security=${job.securityValidation.caseId}, trials=${job.securityValidation.trials}, valid control=1`,
        );
      }

      if (job.validation) {
        console.log(
          `  checks=${job.validation.measuredAttempts}, ` +
            `deadline=${job.validation.deadlineMs}ms, ` +
            `slow=${job.validation.slowDelayMs}ms`,
        );
      }
    }

    return { failed: 0 };
  }

  checkInputs(jobs);

  const git = assertCleanTree(null, options.allowDirty);

  const directory = path.join(ROOT, "data/batches", groupLabel, batchId);

  fs.mkdirSync(directory, {
    recursive: true,
  });

  const snapshot = createWorkspace(ROOT, directory, jobs, git);

  // Optional local-node transaction limit for experimental hardforks. The
  // configured limit does not change gasUsed and only affects this workspace.
  if (process.env.CAMS_LOCAL_GAS_LIMIT) {
    const limit = Number(process.env.CAMS_LOCAL_GAS_LIMIT);
    if (!Number.isSafeInteger(limit) || limit < 21000 || limit > 100000000)
      throw new Error("Invalid CAMS_LOCAL_GAS_LIMIT");
    for (const mode of new Set(jobs.map((job) => job.mode))) {
      fs.appendFileSync(path.join(snapshot.workspaceRoot, `Mode ${mode}`, "hardhat.config.js"),
        `\nmodule.exports.networks.localhost.gas = ${limit};\n`);
    }
  }

  // The node does not disclose its hardfork through standard RPC. The
  // Amsterdam launcher records its explicit node configuration and instance.
  let network = { hardfork: "UNKNOWN", hardforkEvidence: "RPC metadata unavailable" };
  const networkResult = spawnSync(process.execPath, [path.join(ROOT, "utils/networkInfo.js")], { encoding: "utf8", timeout: 10000 });
  if (networkResult.status === 0) {
    try { network = JSON.parse(networkResult.stdout); } catch (_) {}
  }
  if (process.env.CAMS_NETWORK_FILE) {
    const declared = JSON.parse(fs.readFileSync(process.env.CAMS_NETWORK_FILE, "utf8"));
    if (!network.instanceId || declared.instanceId !== network.instanceId)
      throw new Error("Network metadata does not match the active Hardhat instance");
    network = { ...network, hardfork: declared.hardfork, hardforkEvidence: declared.hardforkEvidence, nodeConfigSha256: declared.nodeConfigSha256 };
  }
  if (process.env.CAMS_LOCAL_GAS_LIMIT) network.transactionGasLimit = Number(process.env.CAMS_LOCAL_GAS_LIMIT);
  writeJson(path.join(directory, "network.json"), network);

  const planFile = path.join(directory, "plan.json");

  const outcomesFile = path.join(directory, "outcomes.json");

  const blocksFile = path.join(directory, "blocks.json");

  writeJson(planFile, {
    batchId,
    seed,
    createdAt: new Date().toISOString(),

    git: {
      commit: git.commit,
      dirty: git.dirty,
    },

    source: {
      provenancePath: path.relative(ROOT, snapshot.provenanceFile),
      snapshotSha256: snapshot.provenance.source.sha256,
      execution: "ISOLATED_WORKSPACE",
    },

    options,
    network,

    totalJobs: jobs.length,
    totalMeasured,
    totalWarmup,

    totalBallotAttempts: totalMeasured + totalWarmup,

    jobs: jobs.map(
      ({
        experimentId,
        scenario,
        mode,
        session,
        sessionId,
        runId,
        measuredBallots,
        securityValidation,
      }) => ({
        experimentId,
        scenario,
        mode,
        session,
        sessionId,
        runId,
        measuredBallots,
        ...(securityValidation ? { securityValidation } : {}),
      }),
    ),
  });

  const logFile = path.join(directory, "batch.log");

  const log = fs.openSync(logFile, "wx");

  const e1SummaryFile = path.join(directory, "e1_summary.csv");

  const e2SummaryFile = path.join(directory, "e2_summary.csv");

  const e3SummaryFile = path.join(directory, "e3_summary.csv");
  const securitySummaryFile = path.join(directory, "e3_security_summary.csv");
  const directSummaryFile = path.join(directory, "e3_direct_summary.csv");
  if (jobs.some((job) => job.submissionMode)) {
    fs.writeFileSync(directSummaryFile, SUMMARY_COLUMNS.join(",") + "\n", {
      flag: "wx",
    });
  }
  if (jobs.some((job) => job.securityValidation)) {
    fs.writeFileSync(
      securitySummaryFile,
      security.SUMMARY_COLUMNS.join(",") + "\n",
      { flag: "wx" },
    );
  }

  if (jobs.some((job) => job.experimentId === "E1")) {
    fs.writeFileSync(e1SummaryFile, SUMMARY_COLUMNS.join(",") + "\n", {
      flag: "wx",
    });
  }

  if (jobs.some((job) => job.experimentId === "E2")) {
    fs.writeFileSync(e2SummaryFile, SUMMARY_COLUMNS.join(",") + "\n", {
      flag: "wx",
    });
  }

  if (jobs.some((job) => job.experimentId === "E3")) {
    fs.writeFileSync(e3SummaryFile, TN3_SUMMARY_COLUMNS.join(",") + "\n", {
      flag: "wx",
    });
  }

  const summaryFile = jobs[0].securityValidation
    ? securitySummaryFile
    : jobs[0].submissionMode
    ? directSummaryFile
    : jobs[0].experimentId === "E3"
      ? e3SummaryFile
      : jobs.some((job) => job.experimentId === "E2")
        ? e2SummaryFile
        : e1SummaryFile;

  const report = (message, terminal = true) => {
    const line = `[${new Date().toISOString()}] ${message}`;

    if (terminal) console.log(line);
    fs.writeSync(log, line + "\n");
  };

  let failed = 0;

  const outcomes = [];

  try {
    report("Batch ID: " + batchId, false);
    report("Batch log: " + logFile);
    report("Git commit: " + git.commit, false);
    report("Git dirty: " + git.dirty, false);
    report(`Network: ${network.clientVersion ?? "unknown"}; hardfork: ${network.hardfork}; ${network.hardforkEvidence}`);
    report("Random seed: " + seed, false);
    report("Frozen source: " + snapshot.provenanceFile, false);
    if (git.dirty)
      report(
        "Development snapshot (dirty=true); commit before final measurements.",
      );

    writeJson(outcomesFile, outcomes);
    writeJson(blocksFile, buildBlockSummary(outcomes, jobs));

    let previousSession = null;

    for (const [index, job] of jobs.entries()) {
      if (previousSession !== job.sessionId) {
        report(
          `SESSION START: ${job.experimentId} / ` + `Session ${job.session}`,
        );

        previousSession = job.sessionId;
      }

      const label =
        `${index + 1}/${jobs.length} ` +
        `${job.experimentId} / ` +
        `Session ${job.session} / ` +
        `Mode ${job.mode} / ` +
        `${job.scenario.id}`;

      const results = path.join(
        job.cwd,
        "data/experiments",
        job.experimentId,
        job.scenario.id,
        job.runId,
      );

      const manifestFile = path.join(results, "run.json");
      const workingDirectory = path.join(
        snapshot.workspaceRoot,
        "Mode " + job.mode,
      );

      let manifest = null;
      let jobFailed = false;
      let errorMessage = null;

      const startedAt = new Date().toISOString();

      const startTime = Date.now();

      const env = {
        ...process.env,

        CAMS_EXPERIMENT_ID: job.experimentId,

        CAMS_SCENARIO_ID: job.scenario.id,

        CAMS_RUN_ID: job.runId,

        CAMS_SESSION_ID: job.sessionId,

        CAMS_SOURCE_PROVENANCE: snapshot.provenanceFile,

        CAMS_CIRCUIT_CACHE_DIR: path.join(ROOT, "data/circuit-cache"),

        CAMS_MEASURED_BALLOTS: String(job.measuredBallots),

        CAMS_WARMUP_BALLOTS: String(WARMUP_BALLOTS),

        PTAU,
      };

      for (const name of [
        "CAMS_PIPELINE_TOKEN",
        "CAMS_SETUP_RUN_DIR",
        "CAMS_PIPELINE_SCOPE",
        "CAMS_REUSE_CIRCUITS",
        "CAMS_TN3_CONFIG",
        "CAMS_SECURITY_CONFIG",
        "CAMS_SUBMISSION_MODE",
        "CIRCUITS_DIR",
        "BUILD_DIR",
        "CONTRACTS_DIR",
      ]) {
        delete env[name];
      }

      if (job.securityValidation) {
        env.CAMS_SECURITY_CONFIG = JSON.stringify(job.securityValidation);
      }

      if (job.validation) {
        env.CAMS_TN3_CONFIG = JSON.stringify(job.validation);
      }

      if (job.submissionMode) {
        env.CAMS_SUBMISSION_MODE = job.submissionMode;
      }

      const run = (commandArgs) => {
        fs.writeSync(
          log,
          `\n[${workingDirectory}] node ` + commandArgs.join(" ") + "\n",
        );

        const result = execute(process.execPath, commandArgs, {
          cwd: workingDirectory,
          env,
          stdio: ["ignore", log, log],
        });

        if (result.error) {
          throw result.error;
        }

        if (result.status !== 0) {
          throw new Error(
            `${commandArgs[0]} exited ` +
              `${result.status ?? result.signal ?? "without status"}`,
          );
        }
      };

      report("START " + label);

      try {
        assertSnapshotUnchanged(snapshot);

        run(job.prepareArgs);

        run(job.pipelineArgs);

        manifest = readManifest(manifestFile);

        if (!manifest) {
          throw new Error("Missing or invalid run.json: " + manifestFile);
        }

        const source = manifest.provenance?.git;
        if (
          manifest.sessionId !== job.sessionId ||
          source?.source !== "BATCH_SNAPSHOT" ||
          source.commit !== git.commit ||
          source.dirty !== git.dirty ||
          source.snapshotSha256 !== snapshot.provenance.source.sha256
        ) {
          throw new Error(
            "Run session/source provenance does not match the batch snapshot",
          );
        }

        if (
          (job.validation || job.securityValidation) &&
          !fs.existsSync(path.join(results, "validation.csv"))
        ) {
          throw new Error("E3 validation.csv is missing");
        }

        validateResult(job, manifest);

        assertSnapshotUnchanged(snapshot);

        // Keep the execution environment with each result even when the
        // individual mode folder is shared without the parent batch.
        manifest.networkExecution = network;
        writeJson(manifestFile, manifest);

        const reusedCount = Object.keys(manifest.setup?.reused ?? {}).length;
        const builtCount =
          Object.keys(manifest.setup?.artifacts ?? {}).length - reusedCount;
        report(
          "DONE " +
            label +
            ` (${((Date.now() - startTime) / 1000).toFixed(1)}s; circuits: ${builtCount} built, ${reusedCount} reused)`,
        );
        report("Results: " + results, false);
      } catch (error) {
        failed++;
        jobFailed = true;

        errorMessage = error.message;

        report("FAILED " + label + ": " + error.message.split("\n")[0]);
        report(error.stack ?? error.message, false);

        report("Partial results: " + require("url").pathToFileURL(results).href, false);

        manifest = readManifest(manifestFile) ?? manifest;

        if (manifest) {
          manifest = {
            ...manifest,

            status: manifest.status === "COMPLETED" ? "INVALID" : "FAILED",
          };
        }
      }

      const durationMs = Date.now() - startTime;

      outcomes.push({
        experimentId: job.experimentId,

        scenario: job.scenario.id,

        mode: job.mode,

        session: job.session,

        sessionId: job.sessionId,

        runId: job.runId,

        plannedMeasured: job.measuredBallots,

        plannedWarmup: WARMUP_BALLOTS,

        status: jobFailed ? "FAILED" : "COMPLETED",

        error: errorMessage,

        startedAt,

        finishedAt: new Date().toISOString(),

        durationMs,

        manifestPath: path.relative(ROOT, manifestFile),

        manifestSha256: sha256File(manifestFile),
      });

      writeJson(outcomesFile, outcomes);

      writeJson(blocksFile, buildBlockSummary(outcomes, jobs));

      if (job.experimentId === "E1") {
        fs.appendFileSync(
          e1SummaryFile,

          summaryRow(job, manifest, manifestFile, false).map(csv).join(",") +
            "\n",
        );
      }

      if (job.experimentId === "E2") {
        fs.appendFileSync(
          e2SummaryFile,

          summaryRow(job, manifest, manifestFile, false).map(csv).join(",") +
            "\n",
        );
      }

      if (job.experimentId === "E3") {
        fs.appendFileSync(
          e3SummaryFile,

          validationSummaryRow(job, manifest, manifestFile).map(csv).join(",") +
            "\n",
        );
      }

      if (job.securityValidation) {
        const rows = security.summaryRows(
          job.securityValidation,
          manifest,
          jobFailed,
          {
            manifestPath: path.relative(ROOT, manifestFile),
            manifestSha256: sha256File(manifestFile),
          },
        );
        for (const row of rows) {
          fs.appendFileSync(
            securitySummaryFile,
            security.SUMMARY_COLUMNS.map((key) => csv(row[key])).join(",") +
              "\n",
          );
        }
      }

      if (job.submissionMode) {
        fs.appendFileSync(
          directSummaryFile,
          summaryRow(job, manifest, manifestFile).map(csv).join(",") + "\n",
        );
      }

      if (errorMessage?.startsWith("Frozen batch source changed:")) break;
    }

    const blockSummary = buildBlockSummary(outcomes, jobs);

    writeJson(blocksFile, blockSummary);

    const invalidBlocks = blockSummary.filter(
      (block) => block.status === "INVALID",
    );

    report(
      `FINISHED: ${outcomes.filter((item) => item.status === "COMPLETED").length}/` +
        `${jobs.length} completed; ` +
        `${failed} failed; ${jobs.length - outcomes.length} not run.`,
    );

    report(`Comparison blocks: ${blockSummary.length}`, false);

    report(`Invalid blocks: ${invalidBlocks.length}`, false);

    report("Experiment plan: " + planFile, false);
    report("Outcomes: " + outcomesFile, false);
    report("Blocks: " + blocksFile, false);

    if (fs.existsSync(e1SummaryFile)) {
      report("E1 summary: " + e1SummaryFile);
    }

    if (fs.existsSync(e2SummaryFile)) {
      report("E2 summary: " + e2SummaryFile);
    }

    if (fs.existsSync(e3SummaryFile)) {
      report("E3 summary: " + e3SummaryFile);
    }

    if (fs.existsSync(securitySummaryFile))
      report("E3 security summary: " + securitySummaryFile);

    if (fs.existsSync(directSummaryFile))
      report("E3 direct submission summary: " + directSummaryFile);

    if (invalidBlocks.length > 0) {
      report(
        `${invalidBlocks.length} invalid comparison block(s); see blocks.json and batch.log.`,
      );
    }
  } finally {
    fs.closeSync(log);
  }

  let reviewDirectory = null;
  try {
    const review = require("./utils/exportExperiments").exportBatch(
      ROOT,
      directory,
    );
    reviewDirectory = review.directory;
    console.log("Review folder: " + reviewDirectory);
    if (review.missingFiles.length)
      console.error("Review bundle has missing references; see bundle.json.");
  } catch (error) {
    console.error("Results retained; review export failed: " + error.message);
  }

  try {
    const collected = require("./utils/collectResults").collect(directory);
    for (const folder of collected.made) console.log("Combined results: " + folder);
  } catch (error) {
    console.error("Original results retained; combined collection failed: " + error.message);
  }

  return {
    failed,
    batchId,
    directory,
    logFile,
    planFile,
    outcomesFile,
    blocksFile,
    summaryFile,
    reviewDirectory,
  };
}

if (require.main === module) {
  try {
    const result = main();

    process.exitCode = result.failed ? 1 : 0;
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
  buildBlockSummary,
  getGitInfo,
  assertCleanTree,
  shuffle,
};
