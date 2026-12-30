"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const hash = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function exportBatch(root, batchDirectory) {
  root = path.resolve(root);
  batchDirectory = path.resolve(root, batchDirectory);
  function relative(file) {
    const result = path.relative(root, file);
    if (
      !result ||
      result === ".." ||
      result.startsWith(".." + path.sep) ||
      path.isAbsolute(result)
    )
      throw new Error("Export path is outside the repository: " + file);
    return result;
  }
  relative(batchDirectory);
  const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
  const plan = read(path.join(batchDirectory, "plan.json"));
  const outcomes = read(path.join(batchDirectory, "outcomes.json"));
  const batchLog = fs.readFileSync(
    path.join(batchDirectory, "batch.log"),
    "utf8",
  );
  if (!/^\[[^\]]+\] FINISHED:/m.test(batchLog))
    throw new Error(
      "Batch has not finished. Export it after the runner stops.",
    );

  const group = path.basename(path.dirname(batchDirectory));
  const parent = path.join(root, "data/exports", group);
  const destination = path.join(parent, path.basename(batchDirectory));
  if (fs.existsSync(destination))
    throw new Error("Review folder already exists: " + destination);
  fs.mkdirSync(parent, { recursive: true });
  const temporary = fs.mkdtempSync(path.join(parent, ".export-"));
  const checksums = {};
  const missing = [];
  const selectedRuns = [];
  const setupReferences = new Set();
  const cacheReferences = new Set();
  const visited = new Set();

  function copy(file, required = false, expectedHash = null) {
    const target = relative(file);
    if (!fs.existsSync(file)) {
      if (required) missing.push(target);
      return false;
    }
    const digest = hash(file);
    if (expectedHash && digest !== expectedHash)
      throw new Error("Result changed since batch completion: " + target);
    if (checksums[target]) return true;
    const output = path.join(temporary, target);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.copyFileSync(file, output, fs.constants.COPYFILE_FICLONE);
    if (hash(output) !== digest)
      throw new Error("Export checksum mismatch: " + target);
    checksums[target] = digest;
    return true;
  }

  function resolveReference(reference) {
    if (!path.isAbsolute(reference)) return path.resolve(root, reference);
    if (reference.startsWith(root + path.sep)) return reference;
    // Older artifacts can contain absolute paths from a previous checkout.
    const match = reference.match(
      /(?:^|\/)(Mode [ABC]\/data\/experiments\/.+|data\/batches\/.+)$/,
    );
    return match ? path.join(root, match[1]) : null;
  }

  function includeRun(file, selected = false, expectedHash = null) {
    const rel = relative(file);
    if (selected) selectedRuns.push(rel);
    else setupReferences.add(rel);
    if (!copy(file, true, expectedHash)) return;
    const manifest = read(file);
    const directory = path.dirname(file);
    if (selected) {
      copy(
        path.join(directory, "ballots.csv"),
        manifest.voteStatus === "COMPLETED",
      );
      copy(
        path.join(directory, "validation.csv"),
        (["E3", "E3_SECURITY", "TN3", "TN3_SECURITY"].includes(manifest.experimentId) ||
          manifest.scope === "SECURITY_BOUNDARY_VALIDATION") && manifest.voteStatus === "COMPLETED",
      );
    }
    if (visited.has(rel)) return;
    visited.add(rel);
    copy(
      path.join(directory, "circuit_setup_metrics.csv"),
      Boolean(manifest.setup?.metricsFile),
    );
    copy(
      path.join(directory, "circuit_setup_reused_metrics.csv"),
      Boolean(manifest.setup?.reusedMetricsFile),
    );
    for (const [name, entry] of Object.entries(manifest.setup?.reused ?? {})) {
      if (/^[a-f0-9]{64}$/.test(entry.buildKey ?? "")) {
        if (/^[a-f0-9-]{36}$/.test(entry.generation ?? "")) {
          const evidence = path.join(
            root,
            "data/circuit-cache",
            entry.buildKey,
            entry.generation,
          );
          const file = path.join(evidence, "build.json");
          if (fs.existsSync(file)) {
            const built = read(file);
            const expected = manifest.setup.artifacts?.[name]?.sha256 ?? {};
            if (
              built.identity?.key === entry.buildKey &&
              Object.keys(expected).length &&
              Object.entries(expected).every(
                ([file, digest]) => built.artifacts?.sha256?.[file] === digest,
              )
            ) {
              copy(file);
              copy(
                path.join(evidence, "circuit_setup_metrics.csv"),
                Boolean(built.metrics),
              );
              cacheReferences.add(relative(file));
            }
          }
        }
        const cacheFile = path.join(
          root,
          "data/circuit-cache",
          entry.buildKey,
          "entry.json",
        );
        if (fs.existsSync(cacheFile)) {
          const cached = read(cacheFile);
          const expected = manifest.setup.artifacts?.[name]?.sha256 ?? {};
          if (
            Object.keys(expected).length &&
            Object.entries(expected).every(
              ([file, digest]) => cached.artifacts?.sha256?.[file] === digest,
            )
          ) {
            copy(cacheFile);
            cacheReferences.add(relative(cacheFile));
          }
        }
      }
      if (!entry.sourceRun) continue;
      const source = resolveReference(entry.sourceRun);
      // Inline measurements and immutable cache evidence survive removal of the
      // temporary build workspace. Keep older manifests too when available.
      if (source && (fs.existsSync(source) || !entry.metrics))
        includeRun(source);
      else if (source && entry.metrics) continue;
      else missing.push(entry.sourceRun);
    }
  }

  try {
    for (const name of [
      "plan.json",
      "outcomes.json",
      "blocks.json",
      "source.json",
      "batch.log",
      "retry_runner.js",
      "retry_request.json",
      "executions.json",
      "e1_summary.csv",
      "e2_summary.csv",
      "e3_summary.csv",
      "e3_security_summary.csv",
      "e3_direct_summary.csv",
      "tn1_summary.csv",
      "tn2_summary.csv",
      "tn3_summary.csv",
      "tn3_security_summary.csv",
    ])
      copy(path.join(batchDirectory, name));

    const executionsFile = path.join(batchDirectory, "executions.json");
    if (fs.existsSync(executionsFile))
      for (const execution of read(executionsFile))
        for (const name of [
          "plan.json",
          "retry_request.json",
          "retry_runner.js",
        ])
          copy(path.join(root, execution, name), true);

    const sourceFile = path.join(batchDirectory, "source.json");
    if (fs.existsSync(sourceFile)) {
      const source = read(sourceFile);
      for (const [file, expected] of Object.entries(source.source?.files ?? {}))
        copy(path.join(batchDirectory, "source", file), true, expected);
    }
    for (const outcome of outcomes)
      includeRun(
        path.resolve(root, outcome.manifestPath),
        true,
        outcome.manifestSha256,
      );

    const index = {
      batchId: plan.batchId,
      exportedAt: new Date().toISOString(),
      batchDirectory: relative(batchDirectory),
      git: plan.git,
      plannedJobs: plan.totalJobs,
      completedJobs: outcomes.filter((item) => item.status === "COMPLETED")
        .length,
      failedJobs: outcomes.filter((item) => item.status !== "COMPLETED").length,
      selectedRuns,
      setupReferences: [...setupReferences].filter(
        (file) => !selectedRuns.includes(file),
      ),
      cacheReferences: [...cacheReferences],
      missingFiles: [...new Set(missing)],
    };
    fs.writeFileSync(
      path.join(temporary, "bundle.json"),
      JSON.stringify(index, null, 2) + "\n",
    );
    checksums["bundle.json"] = hash(path.join(temporary, "bundle.json"));
    fs.writeFileSync(
      path.join(temporary, "README.txt"),
      [
        "CAMS-V experiment review bundle",
        "",
        `Batch: ${plan.batchId}`,
        `Jobs: ${index.completedJobs} completed, ${index.failedJobs} failed, ${plan.totalJobs} planned.`,
        "",
        "Start with bundle.json and the batch summary CSV under data/batches/.",
        "selectedRuns lists this batch's measurements. setupReferences contains earlier build evidence only.",
        "Do not count setupReferences as additional independent runs of this batch.",
        "Repository-relative paths are preserved. Original JSON/CSV/log files are copied without changes.",
        "For absolute setup.sourceRun paths, locate the corresponding repository-relative path in bundle.json.",
        "Frozen source is included. Runtime workspace, voter credentials, generated private key files,",
        "node_modules and binary proving artifacts are excluded from this review bundle.",
        "To rerun experiments, use the repository version identified by the recorded commit/source snapshot.",
        index.missingFiles.length
          ? "Some referenced files are missing. See missingFiles in bundle.json."
          : "All referenced result/setup files were found.",
        "",
      ].join("\n"),
    );
    checksums["README.txt"] = hash(path.join(temporary, "README.txt"));
    fs.writeFileSync(
      path.join(temporary, "SHA256SUMS"),
      Object.entries(checksums)
        .sort()
        .map(([file, digest]) => `${digest}  ${file}`)
        .join("\n") + "\n",
    );
    fs.renameSync(temporary, destination);
    return {
      directory: destination,
      ...index,
      files: Object.keys(checksums).length,
    };
  } catch (error) {
    fs.rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
}

if (require.main === module) {
  try {
    if (!process.argv[2])
      throw new Error(
        "Usage: node utils/exportExperiments.js data/batches/<TN>/<batch-ID>",
      );
    const result = exportBatch(path.resolve(__dirname, ".."), process.argv[2]);
    console.log("Review folder: " + result.directory);
    console.log(
      `${result.completedJobs}/${result.plannedJobs} jobs completed; ${result.files} files copied.`,
    );
    if (result.missingFiles.length)
      console.error("Missing references: " + result.missingFiles.join(", "));
  } catch (error) {
    console.error("Export failed: " + error.message);
    process.exitCode = 1;
  }
}

module.exports = { exportBatch };
