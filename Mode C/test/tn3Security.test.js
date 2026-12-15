"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const security = require("../../utils/tn3/tn3Security");
const runner = require("../../run_experiments");
const { exportBatch } = require("../../utils/exportExperiments");

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-security-unit-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
function observation(plan, step, count = 0) {
  const control = step.step === "VALID_CONTROL";
  const accepted = step.expectedStatus === "ACCEPTED";
  return {
    ...step, attempt: count + 1, isWarmup: control,
    status: step.expectedStatus, txHash: accepted ? "0xtest" : undefined,
    blockNumber: accepted ? count + 1 : undefined,
    acceptedCountBefore: String(count), acceptedCountAfter: String(count + Number(accepted)),
    matchingEvents: Number(accepted), nullifierUsed: accepted,
    proofVerifiedLocally: true,
    publicInputsMatchElection: control || plan.mode === "B",
    referenceConsistent: control || plan.mode !== "B",
    honestCheckRejected: !control,
    honestApprovals: 0, honestRefusals: plan.u - (step.corruptSignatures ?? 0),
    error: accepted ? undefined : "execution reverted: Not enough signatures",
  };
}
const control = { trial: 0, step: "VALID_CONTROL", expectedStatus: "ACCEPTED", corruptSignatures: 0 };
function completed(t, plan) {
  const directory = temporary(t), recorder = security.createRecorder(directory, plan);
  for (const [i, step] of [control, ...security.steps(plan)].entries()) {
    assert.equal(recorder.record(observation(plan, step, i)).status, "PASS");
  }
  const accepted = security.steps(plan).filter((step) => step.expectedStatus === "ACCEPTED").length;
  const manifest = {
    status: "COMPLETED", voteStatus: "COMPLETED", scope: security.SCOPE,
    experimentId: "TN3_SECURITY", setup: { status: "REUSED" },
    config: { registeredVoters: 1000, numCandidates: 2, numSelections: 1 },
    planned: { measuredBallots: plan.measuredAttempts, warmupBallots: 1 },
    summary: { attempted: plan.measuredAttempts + 1, measuredAttempts: plan.measuredAttempts,
      measuredAccepted: accepted, accepted: accepted + 1,
      rejected: plan.measuredAttempts - accepted, errors: 0 },
    validation: { plan, summary: recorder.summary() },
  };
  return { directory, recorder, manifest };
}

test("new flag has a bounded workload and preserves existing default and fault plans", () => {
  assert.deepEqual(runner.parseOptions([]).groups, ["TN1", "TN2"]);
  const options = runner.parseOptions(["--tn3-security", "--sessions", "5", "--ballots", "100"]);
  const jobs = runner.makeJobs("TEST", options.groups, null, options);
  assert.equal(jobs.length, 7);
  assert.deepEqual(jobs.map((job) => job.mode), ["A", "B", "C", "C", "A", "B", "C"]);
  assert.deepEqual(jobs.map((job) => job.measuredBallots), [3, 3, 6, 3, 3, 3, 3]);
  assert.ok(jobs.every((job) => job.session === 1 && job.pipelineArgs.includes("--tn3-security") && job.pipelineArgs.includes("--reuse-circuits")));
  assert.equal(runner.makeJobs("TEST", ["TN3"]).length, 12);
  const all = runner.parseOptions(["--tn3-all"]);
  assert.deepEqual(all.groups, ["TN3", "TN3_SECURITY"]);
  assert.equal(runner.makeJobs("TEST", all.groups).length, 19);
  assert.equal(runner.makeJobs("TEST", ["TN3"]).reduce((sum, job) => sum + job.measuredBallots, 0), 42);
  assert.equal(runner.makeJobs("TEST", ["TN1", "TN2"]).length, 115);
  assert.throws(() => runner.parseOptions(["--tn3", "--tn3-security"]), /Choose only one/);
  assert.equal(runner.makeJobs("TEST", options.groups, "B_CID_SUBSTITUTION", options).length, 1);
});

test("plans reject wrong mode, forged counts and invalid trials", () => {
  const plan = security.makePlan("A_CA_BYPASS");
  assert.deepEqual(security.readPlan({ CAMS_SECURITY_CONFIG: JSON.stringify(plan) }, "A"), plan);
  assert.equal(security.readPlan({}, "A"), null);
  assert.throws(() => security.readPlan({ CAMS_SECURITY_CONFIG: JSON.stringify(plan) }, "B"));
  assert.throws(() => security.readPlan({ CAMS_SECURITY_CONFIG: JSON.stringify({ ...plan, measuredAttempts: 100 }) }, "A"));
  assert.throws(() => security.makePlan("OTHER"));
  assert.throws(() => security.makePlan("A_CA_BYPASS", 0));
});

test("new direct and aggregate plans require complete results and remain separate from the original cases", () => {
  for (const item of security.ADDITIONAL_CASES) {
    const plan = security.makePlan(item.id);
    assert.equal(plan.measuredAttempts, 3);
    const manifest = {
      status: "COMPLETED", voteStatus: "COMPLETED", scope: security.SCOPE,
      setup: { status: "REUSED" },
      config: { registeredVoters: 1000, numCandidates: 2, numSelections: 1 },
      planned: { measuredBallots: 3, warmupBallots: 1 },
      summary: { attempted: 4, accepted: 4, measuredAttempts: 3, errors: 0 },
      validation: { plan, summary: { status: "PASS", checked: 3, passed: 3, failed: 0, controlPassed: true, complete: true } },
    };
    assert.doesNotThrow(() => security.validateResult(plan, manifest));
    for (const mutate of [m => m.validation.summary.checked = 2, m => m.validation.summary.controlPassed = false,
      m => m.summary.errors = 1, m => m.config.numCandidates = 4]) {
      const bad = structuredClone(manifest); mutate(bad);
      assert.throws(() => security.validateResult(plan, bad), /incomplete or failed/);
    }
  }
});

for (const item of security.CASES) {
  test(`${item.id}: records actual acceptance/rejection and validates completed evidence`, (t) => {
    const plan = security.makePlan(item.id), { directory, recorder, manifest } = completed(t, plan);
    assert.equal(recorder.summary().status, "PASS");
    runner.validateResult({ securityValidation: plan }, manifest);
    assert.equal(fs.readFileSync(path.join(directory, "ballots.csv"), "utf8").trim().split("\n").length, plan.measuredAttempts + 2);
    assert.equal(fs.readFileSync(path.join(directory, "validation.csv"), "utf8").trim().split("\n").length, plan.measuredAttempts + 2);
    assert.throws(() => security.createRecorder(directory, plan), /EEXIST/);
    for (const [section, key, bad] of [
      ["summary", "accepted", 999], ["summary", "measuredAccepted", 999],
      ["summary", "errors", 1], ["planned", "measuredBallots", 100],
      ["config", "numCandidates", 4], ["validation.summary", "complete", false],
    ]) {
      const altered = structuredClone(manifest);
      const target = section.split(".").reduce((obj, field) => obj[field], altered);
      target[key] = bad;
      assert.throws(() => security.validateResult(plan, altered), /incomplete or failed/);
    }
  });
}

test("checks detect incorrect outcomes, wrong CID assumptions and absent on-chain evidence", () => {
  for (const item of security.CASES) {
    const plan = security.makePlan(item.id), row = observation(plan, security.steps(plan)[0]);
    assert.equal(security.validateObservation(plan, row).status, "PASS");
    for (const change of [
      { status: "ERROR" }, { expectedStatus: "WRONG" },
      { acceptedCountAfter: "88" }, { matchingEvents: 3 }, { nullifierUsed: !row.nullifierUsed },
      { proofVerifiedLocally: false }, { honestCheckRejected: false },
      { publicInputsMatchElection: !row.publicInputsMatchElection },
      { referenceConsistent: !row.referenceConsistent },
    ]) assert.equal(security.validateObservation(plan, { ...row, ...change }).status, "FAIL", JSON.stringify(change));
    if (item.mode === "C") {
      for (const change of [{ error: "RPC disconnected" }, { corruptSignatures: 2 }, { honestApprovals: 1 }, { honestRefusals: 0 }])
        assert.equal(security.validateObservation(plan, { ...row, ...change }).status, "FAIL");
    } else {
      assert.equal(security.validateObservation(plan, { ...row, txHash: undefined }).status, "FAIL");
    }
  }
});

test("C honest/corrupt role counts cover three distinct trustees at both thresholds", () => {
  const plan = security.makePlan("C_CORRUPT_THRESHOLD");
  const below = observation(plan, security.steps(plan)[0]);
  const at = observation(plan, security.steps(plan)[1]);
  assert.equal(below.honestRefusals, 2);
  assert.equal(at.honestRefusals, 1);
  assert.equal(security.validateObservation(plan, at).status, "PASS");
  assert.equal(security.validateObservation(plan, { ...at, honestRefusals: 2 }).status, "FAIL");
});

test("missing control, missing observation and duplicate steps cannot complete", (t) => {
  const plan = security.makePlan("C_CORRUPT_THRESHOLD");
  for (const sequence of [security.steps(plan), [control, ...security.steps(plan).slice(1)], [control, ...Array(6).fill(security.steps(plan)[0])]]) {
    const recorder = security.createRecorder(temporary(t), plan);
    for (const step of sequence) recorder.record(observation(plan, step));
    assert.equal(recorder.summary().status, "FAIL");
  }
});

test("each mode rejects incompatible security parameters before a pipeline starts", (t) => {
  for (const item of security.CASES) {
    const root = temporary(t);
    fs.mkdirSync(path.join(root, "test")); fs.mkdirSync(path.join(root, "data"));
    const voterFile = path.join(root, "data/voter_data_for_db_1000.json");
    fs.writeFileSync(voterFile, JSON.stringify([{ root: "1" }, ...Array.from({ length: 1000 }, (_, i) => ({ hashed_key: String(i + 1) }))]));
    // Actual configuration readers inspect the script constants changed by prepare.js.
    const repo = path.resolve(__dirname, "../..");
    fs.mkdirSync(path.join(root, "scripts"));
    for (const file of ["test/register.js", "test/vote.js", "test/experiment.config.js", "scripts/prepare_aggregation.js"])
      if (fs.existsSync(path.join(repo, `Mode ${item.mode}`, file))) fs.copyFileSync(path.join(repo, `Mode ${item.mode}`, file), path.join(root, file));
    const votePath = path.join(root, "test/vote.js");
    fs.writeFileSync(votePath, fs.readFileSync(votePath, "utf8").replace(/voter_data_for_db_\d+\.json/g, "voter_data_for_db_1000.json").replace(/const NUM_CANDIDATES = \d+;/, "const NUM_CANDIDATES = 2;").replace(/const NUM_SELECTIONS = \d+;/, "const NUM_SELECTIONS = 1;").replace(/const THRESHOLD = \d+;/, "const THRESHOLD = 2;").replace(/const TOTAL_TRUSTEES = \d+;/, "const TOTAL_TRUSTEES = 3;"));
    let register = fs.readFileSync(path.join(root, "test/register.js"), "utf8");
    register = register.replace(/const TOTAL_TRUSTEES = \d+;/, "const TOTAL_TRUSTEES = 3;").replace(/const THRESHOLD = \d+;/, "const THRESHOLD = 2;");
    fs.writeFileSync(path.join(root, "test/register.js"), register);
    const env = { CAMS_SECURITY_CONFIG: JSON.stringify(security.makePlan(item.id)), CAMS_MEASURED_BALLOTS: String(item.mode === "C" ? 6 : 3), CAMS_WARMUP_BALLOTS: "1" };
    const { planRun } = require(`../../Mode ${item.mode}/scripts/run_all`);
    assert.equal(planRun(root, env).config.securityValidation.caseId, item.id);
    assert.throws(() => planRun(root, { ...env, CAMS_MEASURED_BALLOTS: "100" }), /security requires/);
  }
});

test("review export includes security observations and summary, preserves outcomes and verifies file hashes", (t) => {
  const root = temporary(t), plan = security.makePlan("B_CID_SUBSTITUTION");
  const { directory, manifest } = completed(t, plan);
  const runDir = path.join(root, "Mode B/data/experiments/TN3_SECURITY/B_CID_SUBSTITUTION/RUN");
  fs.mkdirSync(runDir, { recursive: true });
  for (const name of ["ballots.csv", "validation.csv"]) fs.copyFileSync(path.join(directory, name), path.join(runDir, name));
  const file = path.join(runDir, "run.json"); fs.writeFileSync(file, JSON.stringify(manifest));
  const batch = path.join(root, "data/batches/TN3_SECURITY/BATCH"); fs.mkdirSync(batch, { recursive: true });
  fs.writeFileSync(path.join(batch, "plan.json"), JSON.stringify({ totalJobs: 1 }));
  fs.writeFileSync(path.join(batch, "outcomes.json"), JSON.stringify([{ status: "COMPLETED", manifestPath: path.relative(root, file), manifestSha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") }]));
  fs.writeFileSync(path.join(batch, "batch.log"), "[TEST] FINISHED: 1/1 completed\n");
  fs.writeFileSync(path.join(batch, "tn3_security_summary.csv"), "caseId,validationStatus\nB_CID_SUBSTITUTION,PASS\n");
  const exported = exportBatch(root, batch);
  assert.deepEqual(exported.missingFiles, []);
  assert.ok(fs.existsSync(path.join(exported.directory, path.relative(root, runDir), "validation.csv")));
  assert.ok(fs.existsSync(path.join(exported.directory, path.relative(root, batch), "tn3_security_summary.csv")));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(exported.directory, path.relative(root, file)))), manifest);
  const sums = fs.readFileSync(path.join(exported.directory, "SHA256SUMS"), "utf8").trim().split("\n");
  for (const line of sums) {
    const [digest, relative] = line.split("  ");
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(exported.directory, relative))).digest("hex"), digest);
  }
});
