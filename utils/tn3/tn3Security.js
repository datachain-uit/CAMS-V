"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const scripts = require("./tn3ScriptCases");

const CASES = Object.freeze([
  {
    id: "A_CA_BYPASS",
    mode: "A",
    description: "Corrupted CA commits a record for an unregistered credential",
  },
  {
    id: "B_CID_SUBSTITUTION",
    mode: "B",
    description:
      "Valid statement accepted with a substituted ciphertext reference",
  },
  {
    id: "C_CORRUPT_THRESHOLD",
    mode: "C",
    description:
      "Contrast t-1 and t corrupt approvers for an unregistered credential",
  },
  {
    id: "C47_CORRUPT_THRESHOLD",
    mode: "C",
    t: 4,
    u: 7,
    description:
      "Contrast t-1 and t corrupt approvers for an unregistered credential",
  },
]);
const ADDITIONAL_CASES = Object.freeze([
  ...["A", "B", "C"].map((mode) => ({
    id: `${mode}_AGGREGATE_MISMATCH`,
    mode,
    description: "Honest trustee refuses an incorrect published aggregate",
  })),
  ...scripts.JOBS,
]);
const SCOPE = "SECURITY_BOUNDARY_VALIDATION";
const isScript = (caseId) => Boolean(scripts.find(caseId));
const isAdditional = (caseId) =>
  isScript(caseId) || /^[ABC]_AGGREGATE_MISMATCH$/.test(caseId);
const comparesThreshold = (caseId) => caseId.endsWith("_CORRUPT_THRESHOLD");

function makePlan(caseId, trials = 3) {
  const item = [...CASES, ...ADDITIONAL_CASES].find((entry) => entry.id === caseId);
  if (!item) throw new Error("Unknown TN3 security case: " + caseId);
  if (!Number.isSafeInteger(trials) || trials < 1 || trials > 100)
    throw new Error("Security trials must be an integer between 1 and 100");
  return {
    kind: "TN3_SECURITY",
    caseId,
    mode: item.mode,
    trials,
    n: 1000,
    q: 2,
    s: 1,
    t: item.t ?? 2,
    u: item.u ?? 3,
    measuredAttempts:
      trials * (comparesThreshold(item.id) ? 2 : (item.cases?.length ?? 1)),
    controlBallots: 1,
    ...(item.script
      ? { script: item.script, cases: item.cases.map((entry) => entry.id) }
      : {}),
  };
}

function readPlan(env, mode) {
  if (!env.CAMS_SECURITY_CONFIG) return null;
  const supplied = JSON.parse(env.CAMS_SECURITY_CONFIG);
  const plan = makePlan(supplied.caseId, supplied.trials);
  if (plan.mode !== mode || !isDeepStrictEqual(plan, supplied))
    throw new Error(
      "Security plan does not match the selected mode/configuration",
    );
  return plan;
}

function steps(plan) {
  return Array.from({ length: plan.trials }, (_, index) => {
    const trial = index + 1;
    return plan.mode === "C"
      ? [
          {
            trial,
            step: "BELOW_THRESHOLD",
            expectedStatus: "REJECTED",
            corruptSignatures: plan.t - 1,
          },
          {
            trial,
            step: "AT_THRESHOLD",
            expectedStatus: "ACCEPTED",
            corruptSignatures: plan.t,
          },
        ]
      : [
          {
            trial,
            step: plan.caseId,
            expectedStatus: "ACCEPTED",
            corruptSignatures: 0,
          },
        ];
  }).flat();
}

function validateObservation(plan, row) {
  const reasons = [];
  const check = (condition, message) => {
    if (!condition) reasons.push(message);
  };
  const expected = row.isWarmup
    ? {
        trial: 0,
        step: "VALID_CONTROL",
        expectedStatus: "ACCEPTED",
        corruptSignatures: 0,
      }
    : steps(plan).find(
        (item) => item.trial === row.trial && item.step === row.step,
      );
  check(Boolean(expected), "Unexpected trial or step");
  check(
    row.status === expected?.expectedStatus,
    "Unexpected acceptance outcome",
  );
  const accepted = expected?.expectedStatus === "ACCEPTED";
  check(
    row.expectedStatus === expected?.expectedStatus,
    "Incorrect expected-status label",
  );
  try {
    check(
      BigInt(row.acceptedCountAfter) - BigInt(row.acceptedCountBefore) ===
        BigInt(accepted ? 1 : 0),
      "Accepted count mismatch",
    );
  } catch {
    reasons.push("Missing or malformed accepted counts");
  }
  check(row.matchingEvents === (accepted ? 1 : 0), "Acceptance event mismatch");
  check(row.nullifierUsed === accepted, "Nullifier state mismatch");
  check(row.proofVerifiedLocally === true, "Raw proof is not locally valid");
  if (accepted)
    check(
      Boolean(row.txHash) && Number.isSafeInteger(row.blockNumber),
      "Missing successful transaction evidence",
    );
  if (row.isWarmup) {
    check(
      row.publicInputsMatchElection === true &&
        row.referenceConsistent === true,
      "Invalid positive control",
    );
  } else {
    check(
      row.honestCheckRejected === true,
      "Honest verification did not reject the attack",
    );
    if (plan.mode === "B") {
      check(
        row.publicInputsMatchElection === true &&
          row.referenceConsistent === false,
        "CID substitution was not isolated from statement validity",
      );
    } else {
      check(
        row.publicInputsMatchElection === false &&
          row.referenceConsistent === true,
        "Attack must use an unregistered credential, not just a malformed proof or wrong CID",
      );
    }
    if (plan.mode === "C") {
      check(
        row.corruptSignatures === expected?.corruptSignatures,
        "Incorrect corrupt signer count",
      );
      check(
        row.honestApprovals === 0 &&
          row.honestRefusals === plan.u - expected?.corruptSignatures,
        "Honest trustee refusal evidence is missing",
      );
      if (!accepted)
        check(
          row.error?.includes("Not enough signatures"),
          "Below-threshold rejection was not caused by the contract threshold check",
        );
    }
  }
  return {
    trial: row.trial,
    step: row.step,
    expectedStatus: expected?.expectedStatus ?? null,
    actualStatus: row.status,
    status: reasons.length ? "FAIL" : "PASS",
    reasons,
  };
}

const BALLOT_COLUMNS = [
  "attempt",
  "trial",
  "isWarmup",
  "step",
  "expectedStatus",
  "status",
  "error",
  "gasUsed",
  "txHash",
  "blockNumber",
  "nullifier",
  "cid",
  "acceptedCountBefore",
  "acceptedCountAfter",
  "matchingEvents",
  "nullifierUsed",
  "proofVerifiedLocally",
  "publicInputsMatchElection",
  "referenceConsistent",
  "honestCheckRejected",
  "corruptSignatures",
  "honestApprovals",
  "honestRefusals",
  "publicInputs",
];
const VALIDATION_COLUMNS = [
  "trial",
  "step",
  "expectedStatus",
  "actualStatus",
  "status",
  "reasons",
];
const csv = (value) =>
  value == null
    ? ""
    : /[",\n\r]/.test(String(value))
      ? '"' + String(value).replace(/"/g, '""') + '"'
      : String(value);

function createRecorder(directory, plan) {
  for (const [name, columns] of [
    ["ballots.csv", BALLOT_COLUMNS],
    ["validation.csv", VALIDATION_COLUMNS],
  ])
    fs.writeFileSync(path.join(directory, name), columns.join(",") + "\n", {
      flag: "wx",
    });
  const rows = [],
    checks = [];
  return {
    rows,
    checks,
    record(row) {
      const result = validateObservation(plan, row);
      rows.push({ ...row });
      checks.push(result);
      fs.appendFileSync(
        path.join(directory, "ballots.csv"),
        BALLOT_COLUMNS.map((key) => csv(row[key])).join(",") + "\n",
      );
      fs.appendFileSync(
        path.join(directory, "validation.csv"),
        VALIDATION_COLUMNS.map((key) =>
          csv(key === "reasons" ? JSON.stringify(result.reasons) : result[key]),
        ).join(",") + "\n",
      );
      return result;
    },
    summary() {
      const measured = rows.filter((row) => !row.isWarmup),
        observed = checks.filter((_, i) => !rows[i].isWarmup);
      const expected = steps(plan);
      const complete =
        rows.length === plan.measuredAttempts + 1 &&
        rows[0]?.isWarmup === true &&
        rows
          .slice(1)
          .every(
            (row, i) =>
              row.trial === expected[i]?.trial &&
              row.step === expected[i]?.step &&
              !row.isWarmup,
          );
      const controlPassed =
        checks[0]?.status === "PASS" && rows[0]?.isWarmup === true;
      return {
        status:
          complete &&
          controlPassed &&
          checks.every((item) => item.status === "PASS")
            ? "PASS"
            : "FAIL",
        checked: measured.length,
        passed: observed.filter((item) => item.status === "PASS").length,
        failed: observed.filter((item) => item.status !== "PASS").length,
        controlPassed,
        complete,
      };
    },
  };
}

function validateResult(plan, manifest) {
  const summary = manifest?.validation?.summary;
  if (isAdditional(plan.caseId)) {
    // Aggregate checks accept every ballot. Script checks count each case.
    const cases = scripts.find(plan.caseId)?.cases;
    const accepted = cases
      ? plan.trials *
        cases.filter((item) => item.outcome.startsWith("ACCEPTED")).length
      : plan.measuredAttempts;
    if (
      manifest?.status !== "COMPLETED" ||
      manifest.voteStatus !== "COMPLETED" ||
      manifest.scope !== SCOPE ||
      !isDeepStrictEqual(manifest.validation?.plan, plan) ||
      summary?.status !== "PASS" ||
      summary.checked !== plan.measuredAttempts ||
      summary.passed !== plan.measuredAttempts ||
      summary.failed !== 0 ||
      !summary.controlPassed ||
      !summary.complete ||
      manifest.planned?.measuredBallots !== plan.measuredAttempts ||
      manifest.planned?.warmupBallots !== 1 ||
      manifest.summary?.attempted !== plan.measuredAttempts + 1 ||
      manifest.summary?.accepted !== accepted + 1 ||
      manifest.summary?.measuredAttempts !== plan.measuredAttempts ||
      manifest.summary?.errors !== 0 ||
      manifest.config?.registeredVoters !== plan.n ||
      manifest.config?.numCandidates !== plan.q ||
      manifest.config?.numSelections !== plan.s ||
      !["COMPLETED", "REUSED", "PARTIALLY_MEASURED"].includes(
        manifest.setup?.status,
      )
    )
      throw new Error("TN3 additional validation is incomplete or failed");
    return;
  }
  const accepted = steps(plan).filter(
    (step) => step.expectedStatus === "ACCEPTED",
  ).length;
  if (
    manifest?.status !== "COMPLETED" ||
    manifest.voteStatus !== "COMPLETED" ||
    manifest.scope !== SCOPE ||
    !isDeepStrictEqual(manifest.validation?.plan, plan) ||
    summary?.status !== "PASS" ||
    summary.checked !== plan.measuredAttempts ||
    summary.passed !== plan.measuredAttempts ||
    summary.failed !== 0 ||
    !summary.controlPassed ||
    !summary.complete ||
    manifest.planned?.measuredBallots !== plan.measuredAttempts ||
    manifest.planned?.warmupBallots !== 1 ||
    manifest.summary?.attempted !== plan.measuredAttempts + 1 ||
    manifest.summary?.measuredAttempts !== plan.measuredAttempts ||
    manifest.summary?.measuredAccepted !== accepted ||
    manifest.summary?.accepted !== accepted + 1 ||
    manifest.summary?.rejected !== plan.measuredAttempts - accepted ||
    manifest.summary?.errors !== 0 ||
    manifest.config?.registeredVoters !== plan.n ||
    manifest.config?.numCandidates !== plan.q ||
    manifest.config?.numSelections !== plan.s ||
    !["COMPLETED", "REUSED", "PARTIALLY_MEASURED"].includes(
      manifest.setup?.status,
    )
  )
    throw new Error("TN3 security validation is incomplete or failed");
}

const SUMMARY_COLUMNS = [
  "caseId",
  "mode",
  "status",
  "validationStatus",
  "checked",
  "passed",
  "failed",
  "controlPassed",
  "accepted",
  "rejected",
  "manifestPath",
  "manifestSha256",
  "t",
  "u",
  "outcome",
];

// One row per case. A script job covers several cases, so it gives several rows.
function summaryRows(plan, manifest, failed, evidence) {
  const checks = manifest?.validation?.summary ?? {};
  const common = {
    mode: plan.mode,
    status: failed ? "FAILED" : manifest?.status,
    controlPassed: checks.controlPassed,
    ...evidence,
    t: plan.mode === "C" ? plan.t : null,
    u: plan.mode === "C" ? plan.u : null,
  };
  const job = scripts.find(plan.caseId);
  if (!job)
    return [
      {
        ...common,
        caseId: plan.caseId,
        validationStatus: failed ? "FAIL" : checks.status,
        checked: checks.checked,
        passed: checks.passed,
        failed: checks.failed,
        accepted: manifest?.summary?.measuredAccepted,
        rejected: manifest?.summary?.rejected,
      },
    ];
  const observed = manifest?.validation?.cases ?? {};
  return job.cases.map((item) => {
    const { checked = 0, passed = 0 } = observed[item.id] ?? {};
    const accepted = item.outcome.startsWith("ACCEPTED");
    return {
      ...common,
      caseId: `${plan.mode}_${item.id}`,
      validationStatus: !failed && passed === plan.trials ? "PASS" : "FAIL",
      checked,
      passed,
      failed: checked - passed,
      accepted: accepted ? passed : 0,
      rejected: accepted ? 0 : passed,
      outcome: item.outcome,
    };
  });
}
module.exports = {
  CASES,
  ADDITIONAL_CASES,
  SCOPE,
  makePlan,
  readPlan,
  steps,
  validateObservation,
  createRecorder,
  validateResult,
  SUMMARY_COLUMNS,
  summaryRows,
  isAdditional,
  isScript,
};
