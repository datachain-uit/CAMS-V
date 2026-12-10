"use strict";

// Legacy setup-only entry point. Share the exact builder used by run_all.js;
// a combined experiment should use run_all.js instead of building twice.
const path = require("node:path");
const { buildOneCircuit, parseArgs } = require("./circom");
const { createSetupRecorder } = require("../utils/circuitSetup");
const { readRunOptions } = require("../utils/voteRun");

function main() {
  const config = parseArgs();
  const directory = process.env.METRICS_DIR ||
    path.join("data", "metrics", "setup_runs", readRunOptions({}).runId);
  const recorder = createSetupRecorder(directory);
  try {
    for (const circuitName of config.circuits) {
      recorder.record(buildOneCircuit({ ...config, circuitName }));
    }
    recorder.finish();
    console.log("Setup metrics: " + path.join(directory, "circuit_setup_metrics.csv"));
  } catch (error) {
    recorder.finish(error.message);
    throw error;
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error("Setup measurement failed:", error.message);
    process.exit(1);
  }
}

module.exports = { main };
