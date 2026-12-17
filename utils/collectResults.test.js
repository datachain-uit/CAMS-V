"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { collect, clean } = require("./collectResults");

test("collects baseline runs once, preserves provenance and redacts credentials", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-results-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = path.join(tmp, "batch"),
    dest = path.join(tmp, "review");
  const run = path.join(input, "emami", "S01_test");
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(
    path.join(input, "batch.json"),
    JSON.stringify({
      batchId: "batch_test",
      status: "COMPLETED",
      git: { commit: "0123456789abcdef", dirty: false },
      jobs: [
        { system: "emami", session: 1, runId: "S01_test", status: "COMPLETED" },
      ],
      options: { rpcUrl: "https://rpc.example/secret-token" },
    }),
  );
  fs.writeFileSync(
    path.join(run, "run.json"),
    JSON.stringify({
      status: "COMPLETED",
      sourceGit: { commit: "abc", dirty: true },
      apiKey: "private-value",
    }),
  );
  fs.writeFileSync(
    path.join(run, "ballots.csv"),
    "attempt,status\n1,ACCEPTED\n",
  );
  const first = collect(input, { destination: dest });
  assert.equal(first.made.length, 1);
  const output = path.join(dest, "E5", "batch_test");
  const batch = JSON.parse(fs.readFileSync(path.join(output, "batch.json")));
  assert.equal(batch.status, "COMPLETED");
  assert.equal(batch.runs[0].sourceGit.dirty, true);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(output, "batch_original.json")))
      .options.rpcUrl,
    "[redacted URL]",
  );
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(output, "runs/emami/S01/run.json")))
      .apiKey,
    "[redacted]",
  );
  assert.match(
    fs.readFileSync(path.join(dest, "INDEX.csv"), "utf8"),
    /E5,batch_test,COMPLETED/,
  );
  assert.equal(collect(input, { destination: dest }).made.length, 0);
});

test("incomplete batches are excluded unless explicitly requested", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-results-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = path.join(tmp, "batch"),
    dest = path.join(tmp, "review");
  fs.mkdirSync(input);
  fs.writeFileSync(
    path.join(input, "batch.json"),
    JSON.stringify({ batchId: "incomplete", status: "RUNNING", jobs: [] }),
  );
  assert.equal(collect(input, { destination: dest }).made.length, 0);
  assert.equal(
    collect(input, { destination: dest, includeIncomplete: true }).made.length,
    1,
  );
  const b = JSON.parse(
    fs.readFileSync(path.join(dest, "E5/incomplete_INCOMPLETE/batch.json")),
  );
  assert.equal(b.status, "INCOMPLETE_OR_RUNNING");
  assert.deepEqual(
    clean({ password: "secret", url: "https://rpc.test/token" }),
    { password: "[redacted]", url: "[redacted URL]" },
  );
});

test("collects Sepolia success and failure without copying logs or secrets", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-sepolia-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = path.join(tmp, "batch"),
    dest = path.join(tmp, "review");
  const result = path.join(input, "results/A/S1");
  fs.mkdirSync(result, { recursive: true });
  fs.writeFileSync(
    path.join(input, "source.json"),
    JSON.stringify({ git: { commit: "abc" } }),
  );
  fs.writeFileSync(
    path.join(input, "outcomes.json"),
    JSON.stringify({
      id: "sepolia_test",
      options: { modes: ["A", "B"], sessions: 1, ballots: 20 },
      git: { commit: "abc", dirty: true },
      outcomes: [
        {
          mode: "A",
          session: 1,
          runId: "s1_A",
          status: "COMPLETED",
          results: "results/A/S1",
        },
        { mode: "B", session: 1, runId: "s1_B", status: "FAILED" },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(input, "batch.log"),
    "private log that must not be copied",
  );
  fs.writeFileSync(
    path.join(result, "run.json"),
    JSON.stringify({
      status: "COMPLETED",
      privateKey: "secret",
      summary: {
        measuredAttempts: 1,
        measuredAccepted: 1,
        gasUsed: { measured: { mean: 100 } },
        timingsMs: {
          endToEndMs: { mean: 250, median: 250, p95: 250 },
          submitToReceiptMs: { mean: 100 },
        },
      },
    }),
  );
  fs.writeFileSync(
    path.join(result, "ballots.csv"),
    "attempt,status\n1,ACCEPTED\n",
  );
  collect(input, { destination: dest });
  const output = path.join(dest, "E4/sepolia_test");
  const meta = JSON.parse(fs.readFileSync(path.join(output, "batch.json")));
  assert.equal(meta.status, "FAILED");
  assert.equal(meta.missingRuns, 1);
  assert.equal(meta.failedJobs, 1);
  assert.equal(fs.existsSync(path.join(output, "batch.log")), false);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(output, "runs/A/S01/run.json")))
      .privateKey,
    "[redacted]",
  );
  assert.match(
    fs.readFileSync(path.join(output, "summary.csv"), "utf8"),
    /A,1,1,100,,250,/,
  );
  const rows = fs
    .readFileSync(path.join(output, "summary.csv"), "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(","));
  const summary = Object.fromEntries(
    rows[0].map((name, i) => [name, rows[1][i]]),
  );
  assert.equal(summary.oalMeanOfRunMediansMs, "250");
  assert.equal(summary.oalMeanOfRunP95Ms, "250");
});

test("separates E1 and E2 from a combined Hardhat batch", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-hardhat-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = path.join(tmp, "batches/TN1_TN2/batch"),
    dest = path.join(tmp, "review");
  fs.mkdirSync(input, { recursive: true });
  const jobs = [
    {
      experimentId: "TN1",
      scenario: { id: "BASE", n: 1000 },
      mode: "A",
      session: 1,
      measuredBallots: 2,
      runId: "runA",
    },
    {
      experimentId: "TN2",
      scenario: { id: "C23", n: 1000 },
      mode: "C",
      session: 1,
      measuredBallots: 2,
      runId: "runC",
    },
  ];
  const outcomes = jobs.map((job) => {
    const rel = path.join(`Mode ${job.mode}`, "results", job.runId, "run.json");
    const file = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ status: "COMPLETED" }));
    fs.writeFileSync(
      path.join(path.dirname(file), "ballots.csv"),
      "attempt,status\n1,ACCEPTED\n",
    );
    return {
      ...job,
      scenario: job.scenario.id,
      status: "COMPLETED",
      manifestPath: rel,
      manifestSha256: crypto
        .createHash("sha256")
        .update(fs.readFileSync(file))
        .digest("hex"),
    };
  });
  fs.writeFileSync(
    path.join(input, "plan.json"),
    JSON.stringify({
      batchId: "mixed",
      totalJobs: 2,
      git: { commit: "abc", dirty: false },
      jobs,
    }),
  );
  fs.writeFileSync(path.join(input, "outcomes.json"), JSON.stringify(outcomes));
  fs.writeFileSync(
    path.join(input, "batch.log"),
    "[2026-01-01] FINISHED: 2/2\n",
  );
  const r = collect(input, { destination: dest, repositoryRoot: tmp });
  assert.equal(r.made.length, 2);
  const e1 = JSON.parse(
    fs.readFileSync(path.join(dest, "E1/mixed/batch.json")),
  );
  const e2 = JSON.parse(
    fs.readFileSync(path.join(dest, "E2/mixed/batch.json")),
  );
  assert.equal(e1.completedJobs, 1);
  assert.equal(e2.completedJobs, 1);
  assert.equal(e1.runs[0].integrity, "MATCH");
  assert.equal(
    fs.existsSync(path.join(dest, "E1/mixed/runs/BASE/A/S01/ballots.csv")),
    true,
  );
  assert.equal(
    fs.existsSync(path.join(dest, "E2/mixed/runs/C23/C/S01/ballots.csv")),
    true,
  );
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(dest, "E1/mixed/plan.json"))).jobs
      .length,
    1,
  );
});
