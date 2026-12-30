"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JOBS, evaluate } = require("./tn3ScriptCases");
const security = require("./tn3Security");
const { makeJobs, parseOptions } = require("../../run_experiments");

const ROOT = path.resolve(__dirname, "../..");
const passingOutput = (job) =>
  job.cases.flatMap((item) => item.lines).join("\n");

test("each script exists and a complete output passes every case", () => {
  for (const job of JOBS) {
    assert(fs.existsSync(path.join(ROOT, `Mode ${job.mode}`, job.script)));
    const rows = evaluate(job.id, 1, { status: 0, output: passingOutput(job) });
    assert.deepEqual(
      rows.map((row) => [row.step, row.status, row.observed]),
      job.cases.map((item) => [item.id, "PASS", item.outcome]),
    );
  }
});

test("a missing line, a failed run and a timeout are not passes", () => {
  for (const job of JOBS) {
    const output = passingOutput(job);
    for (const run of [
      { status: 0, output: "" },
      { status: 1, output },
      { status: null, output, timedOut: true },
    ])
      assert(evaluate(job.id, 1, run).every((row) => row.status === "FAIL"));
  }
});

test("a script job gives one summary row per case and shows partial failures", () => {
  const plan = security.makePlan("A_BALLOT_COPY");
  const rows = security.summaryRows(
    plan,
    {
      status: "COMPLETED",
      validation: {
        summary: { controlPassed: true },
        cases: {
          BALLOT_COPY_RERANDOMIZED: { checked: 3, passed: 3 },
          BALLOT_COPY_BY_CID: { checked: 3, passed: 2 },
        },
      },
    },
    false,
    {},
  );
  assert.deepEqual(
    rows.map((r) => [r.caseId, r.validationStatus, r.accepted, r.outcome]),
    [
      ["A_BALLOT_COPY_RERANDOMIZED", "PASS", 3, "ACCEPTED_UNDETECTED"],
      ["A_BALLOT_COPY_BY_CID", "FAIL", 2, "ACCEPTED_DETECTED"],
    ],
  );
});

test("--e3-all plans the availability, security, script and direct jobs together", () => {
  const { groups } = parseOptions(["--e3-all"]);
  const jobs = makeJobs("test", groups);
  const ids = jobs.map((job) => job.scenario.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const { id } of JOBS) assert(ids.includes(id));
  const direct = jobs.find((job) => job.scenario.id === "C_DIRECT_NO_CA");
  assert.equal(direct.measuredBallots, 20);
  assert(direct.pipelineArgs.includes("--acceptance-only"));
  assert.deepEqual(
    jobs.find((job) => job.scenario.id === "C47_BALLOT_COPY").prepareArgs,
    ["scripts/prepare.js", "1000", "2", "1", "7", "4"],
  );
});
