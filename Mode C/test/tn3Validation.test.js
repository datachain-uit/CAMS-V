"use strict";

// Actual collector/recorders with synthetic workers and chain. No live RPC,
// proofs, IPFS, election artifacts or experiment results are changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const tn3 = require("../utils/tn3Validation");
const { collectApprovals } = require("./vote_modules/collector");
const { createVoteSubmitter } = require("./vote_modules/submit");
const { createRun, readRunOptions, measureAttempt } = require("../utils/voteRun");
const { makeJobs, parseOptions, validateResult } = require("../../run_experiments");

test("Planning isolates TN3, preserves default groups and produces the bounded suite", () => {
  assert.deepEqual(parseOptions([]).groups, ["TN1", "TN2"]);
  assert.deepEqual(parseOptions(["--tn3"]).groups, ["TN3"]);
  assert.throws(() => parseOptions(["--tn2", "--tn3"]), /Choose.*one/);
  const jobs = makeJobs("TEST", ["TN3"]);
  assert.equal(jobs.length, 12);
  assert.equal(jobs.reduce((n, job) => n + job.validation.measuredAttempts, 0), 42);
  assert.deepEqual(new Set(jobs.map((job) => `${job.scenario.t}/${job.scenario.u}`)), new Set(["2/3", "4/7"]));
  for (const job of jobs) {
    for (const flag of ["--reuse-circuits", "--acceptance-only", "--tn3"]) assert.ok(job.pipelineArgs.includes(flag));
    assert.equal(job.validation.trials, 3);
    assert.ok(job.validation.slowDelayMs > job.validation.deadlineMs);
  }
  assert.equal(makeJobs("TEST", ["TN3"], "C23_LATE_RECOVERY").length, 1);
  assert.throws(() => tn3.makePlan({ caseId: "UNKNOWN" }, 2, 3), /Unknown/);
  assert.throws(() => tn3.makePlan({ caseId: "SLOW_CRITICAL", slowDelayMs: 100, deadlineMs: 100 }, 2, 3), /slow delay/);
});

for (const [threshold, totalTrustees] of [[2, 3], [4, 7]]) for (const item of tn3.CASES) {
  test(`${threshold}/${totalTrustees} ${item.id}: expected outcomes, drain, recovery and persistence`, async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-tn3-test-"));
    try {
      const plan = tn3.makePlan({ caseId: item.id, trials: 3, deadlineMs: 150, slowDelayMs: 250, warmupDeadlineMs: 1000 }, threshold, totalTrustees);
      const options = readRunOptions({ CAMS_EXPERIMENT_ID: "TN3", CAMS_SCENARIO_ID: item.id, CAMS_RUN_ID: "TEST",
        CAMS_MEASURED_BALLOTS: String(plan.measuredAttempts), CAMS_WARMUP_BALLOTS: "1" });
      const metadata = { scope: "BALLOT_ACCEPTANCE", validation: plan, config: { numCandidates: 2, numSelections: 1 }, chain: { acceptedCountBefore: "0" } };
      const run = createRun(directory, options, metadata), recorder = tn3.createRecorder(run.directory);
      const used = new Set(), events = [], allRows = [];
      let count = 0, submissions = 0;
      const submit = createVoteSubmitter({ async submitVoteWithTrusteeSignatures(nullifier, hashCipher, cid, signatures) {
        submissions++;
        assert.equal(signatures.length, threshold);
        assert.ok(signatures.every((s) => s.startsWith(`sig:${nullifier}:`)), "Signatures from different requests were mixed");
        assert.equal(used.has(nullifier), false);
        return { hash: "0x" + submissions.toString(16), data: "0xaaaa", async wait() {
          used.add(nullifier); events.push(nullifier); count++;
          return { gasUsed: 123n, blockNumber: count };
        } };
      } });
      const pool = Array.from({ length: totalTrustees }, (_, index) => ({ id: index + 1, async request({ packet, profile }) {
        assert.notEqual(profile.behavior, "OFFLINE", "Known-offline workers must not receive a request");
        await new Promise((resolve) => setTimeout(resolve, profile.delayMs + 1));
        return profile.behavior === "REFUSE" ? { status: "REFUSED" } : { status: "APPROVED", signature: `sig:${packet.nullifier}:${index + 1}` };
      } }));
      for (let i = 0; i < plan.measuredAttempts + 1; i++) {
        const isWarmup = i === 0, step = tn3.stepFor(plan, i - 1, isWarmup), countBefore = count;
        if (isWarmup) assert.equal(Object.keys(step.config.trustees).length, 0);
        let approval;
        const result = await measureAttempt({ attempt: i + 1, isWarmup,
          prepare: async () => ({ nullifier: String(i + 1), choices: [0] }), upload: async () => "ipfs://fixture-" + i,
          submit: async (packet, cid, timings) => {
            approval = await collectApprovals({ pool, packet, threshold, config: step.config, voteIndex: i, trace: true });
            if (approval.status !== "THRESHOLD_REACHED") return { code: 3, reason: "Approval " + approval.status };
            if (isWarmup) {
              await approval.drained;
              assert.equal(approval.trace.filter((event) => event.type === "RESPONSE" && event.status === "APPROVED").length, totalTrustees);
            }
            return submit({ votePayload: { nullifier: packet.nullifier, hashCipherAll: "1", cid } }, approval.signatures, timings);
          } });
        Object.assign(result.row, { approvalStatus: approval.status, timeToThresholdMs: approval.timeToThresholdMs,
          approvalElapsedMs: approval.approvalElapsedMs, trusteeDetails: JSON.stringify(approval.details) });
        run.record(result.row, result.choices); allRows.push(result.row);
        const countAtDecision = count, snapshot = JSON.stringify([approval.status, approval.signatures, approval.details]);
        await approval.drained;
        assert.equal(JSON.stringify([approval.status, approval.signatures, approval.details]), snapshot);
        if (!isWarmup) {
          const check = tn3.validateObservation({ plan, step, row: result.row, approval, countBefore, countAtDecision,
            countAfterDrain: count, matchingEvents: events.filter((v) => v === result.row.nullifier).length,
            nullifierUsed: used.has(result.row.nullifier), snapshotStable: true });
          assert.equal(check.passed, true, JSON.stringify(check.reasons)); recorder.record(check);
        }
      }
      const result = run.finish({ acceptedCountAfter: String(count), validationChecks: recorder.checks });
      assert.equal(result.status, "COMPLETED"); assert.equal(result.validation.summary.status, "PASS");
      assert.equal(result.validation.summary.passed, plan.measuredAttempts);
      assert.equal(count, allRows.filter((r) => r.status === "ACCEPTED").length); assert.equal(submissions, count);
      assert.equal(fs.readFileSync(path.join(run.directory, "validation.csv"), "utf8").trim().split("\n").length, plan.measuredAttempts + 1);
      assert.throws(() => tn3.createRecorder(run.directory), /EEXIST/);
      assert.equal(tn3.assessRun(plan, allRows, recorder.checks.slice(1)).status, "FAIL");
      assert.equal(tn3.assessRun(plan, allRows.map((r, i) => i === 1 ? { ...r, status: "ERROR" } : r), recorder.checks).status, "FAIL");
      result.voteStatus = "COMPLETED"; result.setup = { status: "REUSED" };
      validateResult({ experimentId: "TN3", validation: plan }, result);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
}

test("Unexpected transactions, late commits, event/nullifier mismatches fail validation", () => {
  const plan = tn3.makePlan({ caseId: "OFFLINE_INSUFFICIENT" }, 2, 3), step = tn3.stepFor(plan, 0);
  const observation = { plan, step, row: { attempt: 2, status: "REJECTED", txHash: null, gasUsed: null },
    approval: { status: "INSUFFICIENT_APPROVALS", signatures: [], timeToThresholdMs: null, trace: [] },
    countBefore: "1", countAtDecision: "1", countAfterDrain: "1", matchingEvents: 0, nullifierUsed: false, snapshotStable: true };
  assert.equal(tn3.validateObservation(observation).passed, true);
  for (const changed of [{ countAfterDrain: "2" }, { nullifierUsed: true }, { matchingEvents: 1 }, { snapshotStable: false },
    { row: { ...observation.row, txHash: "0xunexpected", gasUsed: "1" } }])
    assert.equal(tn3.validateObservation({ ...observation, ...changed }).passed, false);
});

test("Normal workloads still fail on rejection without an explicit TN3 plan", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-normal-test-"));
  try {
    const options = readRunOptions({ CAMS_EXPERIMENT_ID: "TEST", CAMS_SCENARIO_ID: "NORMAL", CAMS_RUN_ID: "TEST", CAMS_MEASURED_BALLOTS: "1", CAMS_WARMUP_BALLOTS: "0" });
    const run = createRun(directory, options, { config: { numCandidates: 2, numSelections: 1 }, chain: { acceptedCountBefore: "0" } });
    run.record({ attempt: 1, isWarmup: false, status: "REJECTED" });
    assert.equal(run.finish({ acceptedCountAfter: "0" }).status, "FAILED");
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test("Root batch propagates the exact TN3 plan, persists summaries and keeps dry-run read-only", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-tn3-batch-"));
  const root = path.resolve(__dirname, "../..");
  const write = (file, text = "fixture") => {
    const target = path.join(directory, file);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text);
  };
  const previousLog = console.log;
  try {
    write("run_experiments.js", fs.readFileSync(path.join(root, "run_experiments.js")));
    for (const file of ["utils/experimentWorkspace.js", "utils/provenance.js", "utils/tn3/tn3Security.js"])
      write(file, fs.readFileSync(path.join(root, file)));
    for (const file of ["Mode C/utils/tn3Validation.js", "Mode C/utils/approvalProfile.js", "Mode C/test/vote_modules/collector.js", "Mode C/test/experiment.config.js"])
      write(file, fs.readFileSync(path.join(root, file)));
    for (const file of ["Mode B/circuits/powersOfTau28_hez_final_17.ptau", "Mode C/scripts/prepare.js", "Mode C/scripts/run_all.js",
      "Mode C/data/voter_data_for_db_1000.json", "Mode C/data/voter_secrets_for_script_1000.json"]) write(file);
    write(".gitignore", "data/\nMode C/data/\n");
    const git = (...args) => execFileSync("git", args, { cwd: directory, stdio: "pipe" });
    git("init", "-q"); git("add", ".");
    git("-c", "user.name=CAMS-V Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture");
    const { main } = require(path.join(directory, "run_experiments.js"));
    const calls = [];
    const execute = (command, args, options) => {
      calls.push({ command, args, options });
      assert.equal(command, process.execPath); assert.equal(options.env.CAMS_EXPERIMENT_ID, "TN3");
      const plan = JSON.parse(options.env.CAMS_TN3_CONFIG);
      assert.equal(options.env.CAMS_MEASURED_BALLOTS, String(plan.measuredAttempts));
      assert.equal(options.env.CAMS_WARMUP_BALLOTS, "1");
      if (args[0] === "scripts/run_all.js") {
        assert.ok(args.includes("--tn3"));
        const accepted = Array.from({ length: plan.measuredAttempts }, (_, i) => tn3.stepFor(plan, i).expectedAccepted).filter(Boolean).length;
        const runPath = path.join("Mode C/data/experiments/TN3", options.env.CAMS_SCENARIO_ID, options.env.CAMS_RUN_ID);
        write(path.join(runPath, "run.json"), JSON.stringify({ status: "COMPLETED", voteStatus: "COMPLETED", scope: "BALLOT_ACCEPTANCE",
          sessionId: options.env.CAMS_SESSION_ID,
          provenance: { git: require("../../utils/provenance").gitInfo(options.cwd, options.env) },
          planned: { measuredBallots: plan.measuredAttempts, warmupBallots: 1 }, setup: { status: "REUSED" },
          validation: { ...plan, summary: { status: "PASS", checked: plan.measuredAttempts, passed: plan.measuredAttempts, failed: 0, warmupPassed: true } },
          summary: { attempted: plan.measuredAttempts + 1, measuredAttempts: plan.measuredAttempts, measuredAccepted: accepted,
            accepted: accepted + 1, failed: plan.measuredAttempts - accepted } }));
        write(path.join(runPath, "validation.csv"), "fixture\n");
      }
      return { status: 0 };
    };
    console.log = () => {};
    const result = main(["--tn3"], execute);
    assert.equal(result.failed, 0); assert.equal(calls.length, 24);
    assert.equal(fs.readFileSync(result.summaryFile, "utf8").trim().split("\n").length, 13);
    const before = fs.readdirSync(path.join(directory, "data/batches/TN3")).length;
    main(["--tn3", "--dry-run"], () => { throw new Error("Dry-run executed a child"); });
    assert.equal(fs.readdirSync(path.join(directory, "data/batches/TN3")).length, before);
  } finally { console.log = previousLog; fs.rmSync(directory, { recursive: true, force: true }); }
});

test("Mode C planning rejects mismatched TN3 sample counts before any build", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-tn3-plan-"));
  try {
    fs.mkdirSync(path.join(directory, "test")); fs.mkdirSync(path.join(directory, "data"));
    fs.writeFileSync(path.join(directory, "test/vote.js"), 'const NUM_CANDIDATES = 2; const NUM_SELECTIONS = 1; const TOTAL_TRUSTEES = 3; const THRESHOLD = 2; const VOTES_TO_SIMULATE = 100; "voter_data_for_db_1000.json";');
    fs.writeFileSync(path.join(directory, "test/experiment.config.js"), fs.readFileSync(path.join(__dirname, "experiment.config.js")));
    fs.writeFileSync(path.join(directory, "data/voter_data_for_db_1000.json"), JSON.stringify([{ root: "1" }, ...Array.from({ length: 1000 }, (_, i) => ({ hashed_key: String(i) }))]));
    const { planRun } = require("../scripts/run_all");
    const plan = tn3.makePlan({ caseId: "LATE_RECOVERY" }, 2, 3);
    const env = { CAMS_TN3_CONFIG: JSON.stringify(plan), CAMS_MEASURED_BALLOTS: "6", CAMS_WARMUP_BALLOTS: "1" };
    assert.deepEqual(planRun(directory, env).config.validation, plan);
    assert.throws(() => planRun(directory, { ...env, CAMS_MEASURED_BALLOTS: "100" }), /TN3 requires/);
    assert.throws(() => planRun(directory, { ...env, CAMS_WARMUP_BALLOTS: "0" }), /TN3 requires/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
