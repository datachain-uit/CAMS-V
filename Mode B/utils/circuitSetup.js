"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SETUP_COLUMNS = [
  "circuit",
  "compile_time_s",
  "compile_size_mb",
  "zkey_time_s",
  "zkey_size_mb",
  "export_time_s",
  "export_size_mb",
  "total_time_s",
  "total_size_mb",
  "constraints",
];
const hashFile = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function extractConstraints(output) {
  const match =
    output.match(/# of Constraints:\s*(\d+)/i) ??
    output.match(/constraints:\s*(\d+)/i);
  if (!match)
    throw new Error("Cannot read constraint count from snarkjs r1cs info");
  return Number(match[1]);
}

function setupMeasurement(
  circuit,
  paths,
  times,
  constraints,
  projectRoot,
  nPublic,
) {
  const compileBytes = [paths.r1cs, paths.sym, paths.wasm].reduce(
    (sum, file) => sum + fs.statSync(file).size,
    0,
  );
  const keyBytes = fs.statSync(paths.zkey).size;
  const verifierBytes = fs.statSync(paths.sol).size;
  const mib = (bytes) => bytes / (1024 * 1024);
  return {
    metrics: {
      circuit,
      compile_time_s: times.compileMs / 1000,
      compile_size_mb: mib(compileBytes),
      zkey_time_s: times.zkeyMs / 1000,
      zkey_size_mb: mib(keyBytes),
      export_time_s: times.exportMs / 1000,
      export_size_mb: mib(verifierBytes),
      total_time_s: (times.compileMs + times.zkeyMs + times.exportMs) / 1000,
      total_size_mb: mib(compileBytes + keyBytes + verifierBytes),
      constraints,
    },
    artifacts: {
      publicSignals: nPublic,
      sha256: Object.fromEntries(
        Object.values(paths).map((file) => [
          path.relative(projectRoot, file),
          hashFile(file),
        ]),
      ),
    },
  };
}

function createSetupRecorder(directory, onUpdate = () => {}, environment = {}, lazy = false) {
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, "circuit_setup_metrics.csv");
  let hasCsv = false;
  function ensureCsv() {
    if (hasCsv) return;
    fs.writeFileSync(file, SETUP_COLUMNS.join(",") + "\n", { flag: "wx" });
    hasCsv = true;
  }
  if (!lazy) ensureCsv();
  const setup = {
    status: "BUILDING",
    method: "table5-v1",
    storageUnit: "MiB",
    environment,
    metricsFile: lazy ? null : "circuit_setup_metrics.csv",
    startedAt: new Date().toISOString(),
    finishedAt: null,
    artifacts: {},
    reused: {},
    reusedMetricsFile: null,
  };
  onUpdate(setup);
  return {
    record(result) {
      const name = result.metrics.circuit;
      if (setup.artifacts[name])
        throw new Error(`Duplicate setup circuit: ${name}`);
      ensureCsv();
      setup.metricsFile = "circuit_setup_metrics.csv";
      fs.appendFileSync(
        file,
        SETUP_COLUMNS.map((key) => result.metrics[key]).join(",") + "\n",
      );
      setup.artifacts[name] = result.artifacts;
      onUpdate(setup);
    },
    reuse(name, entry) {
      if (setup.artifacts[name]) throw new Error(`Duplicate setup circuit: ${name}`);
      setup.artifacts[name] = entry.artifacts;
      setup.reused[name] = {
        buildKey: entry.identity.key, builtAt: entry.builtAt, sourceRun: entry.sourceRun,
        generation: entry.generation ?? null,
        ...(entry.metrics ? { metrics: entry.metrics } : {}),
      };
      // Original measurements are references, never fresh setup samples.
      if (entry.metrics) {
        const referenceFile = path.join(directory, "circuit_setup_reused_metrics.csv");
        if (!setup.reusedMetricsFile) fs.writeFileSync(referenceFile,
          [...SETUP_COLUMNS, "build_key", "built_at", "source_run"].join(",") + "\n", { flag: "wx" });
        const cell = (value) => '"' + String(value ?? "").replace(/"/g, '""') + '"';
        fs.appendFileSync(referenceFile, [
          ...SETUP_COLUMNS.map((key) => entry.metrics[key]), entry.identity.key, entry.builtAt, entry.sourceRun,
        ].map(cell).join(",") + "\n");
        setup.reusedMetricsFile = "circuit_setup_reused_metrics.csv";
      }
      onUpdate(setup);
    },
    finish(error = null) {
      const reused = Object.keys(setup.reused).length;
      setup.status = error ? "FAILED" : !reused ? "COMPLETED"
        : reused === Object.keys(setup.artifacts).length ? "REUSED" : "PARTIALLY_MEASURED";
      setup.finishedAt = new Date().toISOString();
      if (error) setup.error = error;
      onUpdate(setup);
      return setup;
    },
  };
}

function verifySetupArtifacts(projectRoot, setup) {
  if (!["COMPLETED", "REUSED", "PARTIALLY_MEASURED"].includes(setup?.status)) return;
  const names = Object.keys(setup.artifacts ?? {});
  if (!names.length)
    throw new Error("Measured build has no artifact fingerprints");
  for (const name of names) {
    for (const [relative, expected] of Object.entries(
      setup.artifacts[name].sha256,
    )) {
      if (hashFile(path.resolve(projectRoot, relative)) !== expected) {
        throw new Error(
          `Circuit artifact changed after setup measurement: ${relative}`,
        );
      }
    }
  }
}

module.exports = {
  SETUP_COLUMNS,
  extractConstraints,
  setupMeasurement,
  createSetupRecorder,
  verifySetupArtifacts,
  hashFile,
};
