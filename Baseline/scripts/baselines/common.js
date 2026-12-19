"use strict";

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const COLUMNS = [
  "attempt",
  "isWarmup",
  "batchId",
  "batchSize",
  "status",
  "txGasUsed",
  "bvcGas",
  "oalMs",
  "prepareMs",
  "batchAssemblyMs",
  "batchProcessingMs",
  "submitToReceiptMs",
  "txHash",
  "blockNumber",
  "error",
];
const csv = (values) =>
  values
    .map((v) => {
      const s = v == null ? "" : String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
    })
    .join(",") + "\n";
function json(file, value) {
  fs.writeFileSync(
    file + ".tmp",
    JSON.stringify(
      value,
      (_, v) => (typeof v === "bigint" ? v.toString() : v),
      2,
    ) + "\n",
  );
  fs.renameSync(file + ".tmp", file);
}
function stats(values, { nearestRankP95 = false } = {}) {
  if (!values.length) return null;
  assert(values.every(Number.isFinite), "Non-finite measurement");
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (p) => {
    const x = (n - 1) * p,
      i = Math.floor(x);
    return sorted[i] + (sorted[Math.min(i + 1, n - 1)] - sorted[i]) * (x - i);
  };
  return {
    n,
    mean,
    sampleSd:
      n > 1
        ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1))
        : null,
    min: sorted[0],
    median: quantile(0.5),
    p95: nearestRankP95 ? sorted[Math.ceil(0.95 * n) - 1] : quantile(0.95),
    max: sorted[n - 1],
  };
}
async function sha256(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
function filesBelow(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? filesBelow(p) : e.isFile() ? [p] : [];
  });
}
async function fingerprint(root, inputs) {
  const files = new Set([
    ...filesBelow(path.join(root, "contracts")),
    ...inputs.map((p) => path.join(root, p)),
  ]);
  const hashes = {};
  for (const p of [...files].sort())
    hashes[path.relative(root, p)] = await sha256(p);
  return hashes;
}
function git(root) {
  try {
    return {
      commit: execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim(),
      dirty: Boolean(
        execFileSync(
          "git",
          [
            "status",
            "--porcelain",
            "--untracked-files=normal",
            "--",
            ":(top)",
            ":(top,exclude)data/results",
          ],
          {
            cwd: root,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          },
        ).trim(),
      ),
    };
  } catch {
    return null;
  }
}
async function compilerProfile(hre, contract) {
  const build = await hre.artifacts.getBuildInfo(contract);
  assert(build, "Missing compiler build info: " + contract);
  const s = build.input.settings;
  assert.equal(build.solcVersion, "0.8.20");
  assert.equal(s.optimizer.enabled, true);
  assert.equal(s.optimizer.runs, 200);
  assert.equal(s.optimizer.details.yul, false);
  assert.equal(s.evmVersion, "paris");
  return {
    version: build.solcVersion,
    evmVersion: s.evmVersion,
    optimizer: s.optimizer,
  };
}
function receiptData(receipt) {
  assert.equal(Number(receipt.status), 1, "Acceptance transaction reverted");
  const gas = Number(receipt.gasUsed.toString());
  assert(Number.isSafeInteger(gas) && gas > 0, "Invalid receipt gas");
  return {
    txGasUsed: gas,
    txHash: receipt.hash || receipt.transactionHash,
    blockNumber: receipt.blockNumber,
  };
}
class Run {
  constructor(dir, metadata) {
    fs.mkdirSync(dir); // Unique output directory is required. Never overwrite a run.
    this.dir = dir;
    this.rows = [];
    this.metadata = {
      schemaVersion: 1,
      status: "RUNNING",
      startedAt: new Date().toISOString(),
      ...metadata,
      measurement: {
        bvc: "Receipt gas per accepted ballot. For a batch: receipt gas / actual accepted batch size.",
        oal: "Monotonic elapsed time from each ballot's preparation start to its successful acceptance receipt.",
        excluded: [
          "credential registration",
          "deployment",
          "circuit compilation and setup",
          "tally",
          "post-receipt validation",
          "result-file writing",
        ],
        externalBatchCollectionWaitMs: 0,
        batchNote:
          "A full batch is prepared locally without an injected arrival delay. Each ballot includes its own preparation, the remaining serial batch assembly, shared BB/proof processing and the shared receipt. Batch latency is never divided by batch size.",
        warmupExcludedFromStatistics: true,
        failedRunsExcludedFromFinalSummary: true,
        independenceUnit:
          "fresh election deployment / session; ballots sharing an Emami batch are not independent transactions",
      },
    };
    fs.writeFileSync(path.join(dir, "ballots.csv"), csv(COLUMNS));
    this.save();
  }
  save(extra = {}) {
    Object.assign(this.metadata, extra);
    json(path.join(this.dir, "run.json"), this.metadata);
  }
  add(row) {
    if (row.status === "ACCEPTED") {
      assert(row.txHash && row.txGasUsed > 0 && row.batchSize > 0);
      assert.equal(row.bvcGas, row.txGasUsed / row.batchSize);
      for (const key of [
        "oalMs",
        "prepareMs",
        "batchAssemblyMs",
        "batchProcessingMs",
        "submitToReceiptMs",
      ])
        assert(
          Number.isFinite(row[key]) && row[key] >= 0,
          "Invalid timing " + key,
        );
      const sum =
        row.prepareMs +
        row.batchAssemblyMs +
        row.batchProcessingMs +
        row.submitToReceiptMs;
      assert(
        Math.abs(row.oalMs - sum) < 0.01,
        "OAL phases do not sum to end-to-end time",
      );
    }
    fs.appendFileSync(
      path.join(this.dir, "ballots.csv"),
      csv(COLUMNS.map((k) => row[k])),
    );
    this.rows.push(row);
  }
  complete(validation) {
    const accepted = this.rows.filter((r) => r.status === "ACCEPTED");
    const measured = accepted.filter((r) => !r.isWarmup);
    const warmup = accepted.filter((r) => r.isWarmup);
    assert.equal(
      this.rows.length,
      accepted.length,
      "A failed attempt occurred",
    );
    assert.equal(measured.length, this.metadata.measuredBallots);
    assert.equal(warmup.length, this.metadata.warmupBallots);
    const txs = new Map();
    for (const row of accepted) {
      const group = txs.get(row.txHash) || [];
      group.push(row);
      txs.set(row.txHash, group);
    }
    for (const group of txs.values()) {
      assert.equal(
        group.length,
        group[0].batchSize,
        "Missing ballot rows for a receipt",
      );
      assert(
        group.every(
          (r) =>
            r.isWarmup === group[0].isWarmup &&
            r.txGasUsed === group[0].txGasUsed &&
            r.batchId === group[0].batchId,
        ),
      );
    }
    const measuredTx = [...txs.values()].filter((g) => !g[0].isWarmup);
    this.save({
      status: "COMPLETED",
      finishedAt: new Date().toISOString(),
      acceptedBallots: accepted.length,
      measuredAccepted: measured.length,
      measuredTransactions: measuredTx.length,
      measuredTotalGas: measuredTx.reduce((a, g) => a + g[0].txGasUsed, 0),
      bvcGas: stats(measured.map((r) => r.bvcGas)),
      oalMs: stats(measured.map((r) => r.oalMs), { nearestRankP95: true }),
      batchServiceMs:
        this.metadata.batchSize > 1
          ? stats(
              measuredTx.map(
                (g) => g[0].batchProcessingMs + g[0].submitToReceiptMs,
              ),
            )
          : null,
      validation,
    });
  }
  fail(error, status = "FAILED") {
    this.save({
      status,
      finishedAt: new Date().toISOString(),
      error: error.stack || String(error),
      acceptedBallots: this.rows.filter((r) => r.status === "ACCEPTED").length,
    });
  }
}
module.exports = {
  csv,
  json,
  stats,
  sha256,
  fingerprint,
  git,
  compilerProfile,
  receiptData,
  Run,
};
