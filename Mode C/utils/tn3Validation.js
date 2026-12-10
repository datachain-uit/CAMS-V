"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CASES = [
  {
    id: "SLOW_REDUNDANT",
    description: "Enough non-delayed trustees; do not wait for stragglers",
  },
  {
    id: "SLOW_CRITICAL",
    description: "A delayed approval is required; timeout without submission",
  },
  {
    id: "OFFLINE_BOUNDARY",
    description: "Known-offline trustees leave exactly t online",
  },
  {
    id: "OFFLINE_INSUFFICIENT",
    description: "Known-offline trustees leave fewer than t online",
  },
  {
    id: "REFUSE_INSUFFICIENT",
    description: "Explicit refusals leave fewer than t approvals",
  },
  {
    id: "LATE_RECOVERY",
    description:
      "Timeout stays final after late replies; next ballot works after drain",
  },
];
const DEFAULTS = Object.freeze({
  trials: 3,
  deadlineMs: 5000,
  slowDelayMs: 6000,
  warmupDeadlineMs: 100000,
  seed: 2026,
});

function makePlan(config, threshold, totalTrustees) {
  const plan = {
    ...DEFAULTS,
    ...config,
    kind: "TN3_VALIDATION",
    threshold,
    totalTrustees,
  };
  if (!CASES.some((item) => item.id === plan.caseId))
    throw new Error("Unknown TN3 case: " + plan.caseId);
  for (const name of [
    "trials",
    "deadlineMs",
    "slowDelayMs",
    "warmupDeadlineMs",
    "threshold",
    "totalTrustees",
  ])
    if (
      !Number.isSafeInteger(plan[name]) ||
      plan[name] < 1 ||
      plan[name] > 2147483647
    )
      throw new Error("Invalid TN3 " + name);
  if (
    !Number.isSafeInteger(plan.seed) ||
    threshold > totalTrustees ||
    plan.slowDelayMs <= plan.deadlineMs ||
    plan.warmupDeadlineMs < plan.deadlineMs
  )
    throw new Error(
      "TN3 requires valid t/u, a slow delay greater than the test deadline, and a sufficient warm-up budget",
    );
  plan.measuredAttempts =
    plan.trials * (plan.caseId === "LATE_RECOVERY" ? 2 : 1);
  return plan;
}

function readPlan(env, threshold, totalTrustees) {
  if (!env.CAMS_TN3_CONFIG) return null;
  return makePlan(JSON.parse(env.CAMS_TN3_CONFIG), threshold, totalTrustees);
}

function stepFor(plan, index, isWarmup = false) {
  const recovery =
    !isWarmup && plan.caseId === "LATE_RECOVERY" && index % 2 === 1;
  const trial = isWarmup
    ? 0
    : Math.floor(index / (plan.caseId === "LATE_RECOVERY" ? 2 : 1)) + 1;
  const normal = isWarmup || recovery;
  let behavior = "NORMAL",
    affected = 0,
    expectedApproval = "THRESHOLD_REACHED";
  if (!normal) {
    if (plan.caseId === "SLOW_REDUNDANT") {
      behavior = "SLOW";
      affected = plan.totalTrustees - plan.threshold;
    } else if (["SLOW_CRITICAL", "LATE_RECOVERY"].includes(plan.caseId)) {
      behavior = "SLOW";
      affected = plan.totalTrustees - plan.threshold + 1;
      expectedApproval = "TIMEOUT";
    } else {
      behavior = plan.caseId === "REFUSE_INSUFFICIENT" ? "REFUSE" : "OFFLINE";
      affected =
        plan.totalTrustees -
        plan.threshold +
        (plan.caseId === "OFFLINE_BOUNDARY" ? 0 : 1);
      expectedApproval =
        plan.caseId === "OFFLINE_BOUNDARY"
          ? "THRESHOLD_REACHED"
          : "INSUFFICIENT_APPROVALS";
    }
  }
  // Rotate affected identities deterministically across trials; no jitter.
  const offset =
    (((plan.seed + trial - 1) % plan.totalTrustees) + plan.totalTrustees) %
    plan.totalTrustees;
  const affectedIds = Array.from(
    { length: affected },
    (_, i) => ((offset + i) % plan.totalTrustees) + 1,
  );
  const deadlineMs = isWarmup ? plan.warmupDeadlineMs : plan.deadlineMs;
  const config = {
    scenarioId: "TN3_" + plan.caseId,
    deadlineMs,
    seed: plan.seed,
    defaultTrustee: { behavior: "NORMAL", delayMs: 0, jitterMs: 0 },
    trustees: {},
  };
  for (const id of affectedIds)
    config.trustees[id] = {
      behavior,
      delayMs: behavior === "SLOW" ? plan.slowDelayMs : 0,
      jitterMs: 0,
    };
  return {
    trial,
    role: isWarmup ? "WARMUP" : recovery ? "RECOVERY" : "CASE",
    expectedApproval,
    expectedAccepted: expectedApproval === "THRESHOLD_REACHED",
    behavior,
    affectedIds,
    config,
  };
}

function validateObservation({
  plan,
  step,
  row,
  approval,
  countBefore,
  countAtDecision,
  countAfterDrain,
  matchingEvents,
  nullifierUsed,
  snapshotStable,
}) {
  const reasons = [];
  const check = (condition, reason) => {
    if (!condition) reasons.push(reason);
  };
  const expectedAccepted = step.expectedAccepted;
  check(
    approval?.status === step.expectedApproval,
    "Unexpected collector status",
  );
  check(
    row.status === (expectedAccepted ? "ACCEPTED" : "REJECTED"),
    "Unexpected ballot outcome",
  );
  check(
    BigInt(countAtDecision) - BigInt(countBefore) ===
      BigInt(expectedAccepted ? 1 : 0),
    "Unexpected accepted-count change",
  );
  check(
    BigInt(countAfterDrain) === BigInt(countAtDecision),
    "Late work changed accepted count",
  );
  check(
    matchingEvents === (expectedAccepted ? 1 : 0),
    "Unexpected VotePublished event count",
  );
  check(
    nullifierUsed === expectedAccepted,
    "Nullifier state disagrees with expected outcome",
  );
  check(snapshotStable, "Collector result changed after drain");
  if (expectedAccepted) {
    check(Boolean(row.txHash), "Accepted ballot has no transaction hash");
    check(
      approval?.signatures.length === plan.threshold,
      "Did not submit exactly t approvals",
    );
    check(
      row.submittedSignatures === plan.threshold,
      "Submitted signature count mismatch",
    );
    check(
      Number.isFinite(approval?.timeToThresholdMs) &&
        approval.timeToThresholdMs <= step.config.deadlineMs,
      "Threshold was not reached within the deadline",
    );
  } else {
    check(
      !row.txHash && row.gasUsed == null,
      "Rejected case unexpectedly submitted a transaction",
    );
    check(
      approval?.timeToThresholdMs == null,
      "Failed collection has a successful threshold latency",
    );
  }
  const late = (approval?.trace ?? []).filter(
    (event) => event.type === "RESPONSE" && event.late,
  );
  if (step.behavior === "SLOW") {
    check(
      late.some((event) => step.affectedIds.includes(event.trusteeId)),
      "No delayed response observed after the decision",
    );
    if (expectedAccepted)
      check(
        (approval?.details ?? [])
          .filter((item) => item.status === "APPROVED")
          .every((item) => !step.affectedIds.includes(item.trusteeId)),
        "Acceptance depended on a deliberately delayed trustee",
      );
  }
  if (step.expectedApproval === "TIMEOUT")
    check(
      approval?.approvalElapsedMs >= step.config.deadlineMs,
      "Timeout returned before its deadline",
    );
  return {
    attempt: row.attempt,
    trial: step.trial,
    role: step.role,
    expectedApproval: step.expectedApproval,
    observedApproval: approval?.status ?? null,
    expectedAccepted,
    observedStatus: row.status,
    passed: reasons.length === 0,
    reasons,
    deadlineMs: step.config.deadlineMs,
    affectedIds: step.affectedIds,
    behavior: step.behavior,
    countBefore: String(countBefore),
    countAtDecision: String(countAtDecision),
    countAfterDrain: String(countAfterDrain),
    matchingEvents,
    nullifierUsed,
    snapshotStable,
    lateResponses: late.map(({ trusteeId, atMs, status }) => ({
      trusteeId,
      atMs,
      status,
    })),
  };
}

function assessRun(plan, rows, checks) {
  const measured = rows.filter((row) => !row.isWarmup);
  const warmups = rows.filter((row) => row.isWarmup);
  let passed = 0;
  for (let i = 0; i < checks.length; i++) {
    const result = checks[i],
      row = measured[i],
      step = stepFor(plan, i);
    if (
      row &&
      result.attempt === row.attempt &&
      result.trial === step.trial &&
      result.role === step.role &&
      result.expectedApproval === step.expectedApproval &&
      result.observedApproval === step.expectedApproval &&
      row.approvalStatus === step.expectedApproval &&
      row.status === (step.expectedAccepted ? "ACCEPTED" : "REJECTED") &&
      result.observedStatus === row.status &&
      result.passed === true
    )
      passed++;
  }
  const warmupPassed = warmups.length === 1 && warmups[0].status === "ACCEPTED";
  const complete =
    warmupPassed &&
    measured.length === plan.measuredAttempts &&
    checks.length === measured.length &&
    passed === measured.length;
  return {
    status: complete ? "PASS" : "FAIL",
    plannedChecks: plan.measuredAttempts,
    checked: checks.length,
    passed,
    failed: checks.length - passed,
    warmupPassed,
    resultsFile: "validation.csv",
    purpose:
      "Supporting implementation validation; not an availability estimate or throughput benchmark",
  };
}

const VALIDATION_COLUMNS = [
  "attempt",
  "trial",
  "role",
  "expectedApproval",
  "observedApproval",
  "expectedAccepted",
  "observedStatus",
  "passed",
  "reasons",
  "deadlineMs",
  "affectedIds",
  "behavior",
  "countBefore",
  "countAtDecision",
  "countAfterDrain",
  "matchingEvents",
  "nullifierUsed",
  "snapshotStable",
  "lateResponses",
];
const csv = (value) => {
  if (value == null) return "";
  const s = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
function createRecorder(directory) {
  const file = path.join(directory, "validation.csv"),
    checks = [];
  fs.writeFileSync(file, VALIDATION_COLUMNS.join(",") + "\n", { flag: "wx" });
  return {
    checks,
    record(result) {
      checks.push(result);
      fs.appendFileSync(
        file,
        VALIDATION_COLUMNS.map((key) => csv(result[key])).join(",") + "\n",
      );
    },
  };
}

module.exports = {
  CASES,
  DEFAULTS,
  makePlan,
  readPlan,
  stepFor,
  validateObservation,
  assessRun,
  createRecorder,
};
