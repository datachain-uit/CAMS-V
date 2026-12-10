"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");
const { verifierSource } = require("../utils/verifierSource");
const { extractConstraints, setupMeasurement, createSetupRecorder, hashFile } = require("../utils/circuitSetup");
const { updatePipeline } = require("../utils/voteRun");
const { buildIdentity, reusableBuild, saveBuild, hasSetupMetrics } = require("../utils/circuitBuildState");

function run(cmd, args, capture = false) {
  console.log("\n$ " + cmd + " " + args.join(" "));
  const result = spawnSync(cmd, args, {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) throw result.error;
  if (capture) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  if (result.status !== 0) throw new Error("Command failed: " + cmd + " " + args.join(" "));
  return (result.stdout ?? "") + (result.stderr ?? "");
}

function buildOneCircuit({
  circuitName, circuitsDir, buildRoot, contractsDir, ptauPath,
  projectRoot = process.cwd(), command = run, now = () => performance.now(),
}) {
  if (!["VoteProofCombined", "PartialDecryption", "TallyValidity"].includes(circuitName)) {
    throw new Error("Unsupported circuit: " + circuitName);
  }
  const circuitFile = path.join(circuitsDir, circuitName + ".circom");
  for (const file of [circuitFile, ptauPath]) {
    if (!fs.existsSync(file)) throw new Error("Missing file: " + file);
  }
  const outDir = path.join(buildRoot, circuitName);
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(contractsDir, { recursive: true });
  const paths = {
    circuitFile,
    r1cs: path.join(outDir, circuitName + ".r1cs"),
    sym: path.join(outDir, circuitName + ".sym"),
    wasm: path.join(outDir, circuitName + "_js", circuitName + ".wasm"),
    zkey: path.join(outDir, circuitName + ".zkey"),
    vkey: path.join(outDir, circuitName + "_vkey.json"),
    sol: path.join(contractsDir, circuitName + "Verifier.sol"),
  };
  const zkey0 = path.join(outDir, circuitName + "_0000.zkey");
  const times = {};
  let started = now();
  command("circom", [
    circuitFile, "--r1cs", "--wasm", "--sym",
    "-l", path.join(projectRoot, "node_modules"), "-l", circuitsDir, "-o", outDir,
  ]);
  times.compileMs = now() - started;
  for (const file of [paths.r1cs, paths.sym, paths.wasm]) {
    if (!fs.existsSync(file)) throw new Error("Missing compile artifact: " + file);
  }
  const constraints = extractConstraints(command("npx", ["snarkjs", "r1cs", "info", paths.r1cs], true));

  started = now();
  command("npx", ["snarkjs", "groth16", "setup", paths.r1cs, ptauPath, zkey0]);
  const entropy = process.env.ZKEY_ENTROPY || circuitName + "-" + Date.now();
  command("npx", [
    "snarkjs", "zkey", "contribute", zkey0, paths.zkey,
    "--name=key1", "-v", "-e=" + entropy,
  ]);
  times.zkeyMs = now() - started;

  // Verification-key export and zkey verification remain real build checks;
  // they are outside the three measured columns of Table 5.
  command("npx", ["snarkjs", "zkey", "export", "verificationkey", paths.zkey, paths.vkey]);
  command("npx", ["snarkjs", "zkey", "verify", paths.r1cs, ptauPath, paths.zkey]);
  const nPublic = JSON.parse(fs.readFileSync(paths.vkey, "utf8")).nPublic;
  started = now();
  command("npx", ["snarkjs", "zkey", "export", "solidityverifier", paths.zkey, paths.sol]);
  fs.writeFileSync(paths.sol, verifierSource(
    fs.readFileSync(paths.sol, "utf8"), circuitName, nPublic, fs.readFileSync(circuitFile, "utf8"),
  ));
  times.exportMs = now() - started;
  return {
    outDir, ...paths,
    ...setupMeasurement(circuitName, paths, times, constraints, projectRoot, nPublic),
  };
}

function parseArgs(env = process.env, args = process.argv.slice(2)) {
  return {
    circuitsDir: env.CIRCUITS_DIR || "circuits",
    buildRoot: env.BUILD_DIR || path.join("circuits", "build"),
    contractsDir: env.CONTRACTS_DIR || "contracts",
    ptauPath: env.PTAU || path.join("circuits", "powersOfTau28_hez_final_16.ptau"),
    circuits: args.length ? args : ["TallyValidity"],
  };
}

async function main({ root = process.cwd(), env = process.env, args = process.argv.slice(2), command = run, build = buildOneCircuit } = {}) {
  const config = parseArgs(env, args);
  let recorder = null;
  const reuse = env.CAMS_REUSE_CIRCUITS === "1";
  const cacheRoot = env.CAMS_CIRCUIT_CACHE_DIR || path.join(root, "data/circuit-cache");
  if (reuse && (config.circuitsDir !== "circuits" || config.buildRoot !== path.join("circuits", "build") || config.contractsDir !== "contracts"))
    throw new Error("Circuit reuse requires the standard project paths");
  let environment;
  if (env.CAMS_SETUP_RUN_DIR) {
    const directory = env.CAMS_SETUP_RUN_DIR;
    const token = env.CAMS_PIPELINE_TOKEN;
    // Validate ownership before creating a CSV or touching existing artifacts.
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, "run.json"), "utf8"));
    if (!token || manifest.pipeline?.owner !== token || manifest.status !== "BUILDING") {
      throw new Error("Invalid setup-run reservation");
    }
    environment = {
      circom: command("circom", ["--version"], true).trim(),
      ptauSha256: hashFile(path.resolve(root, config.ptauPath)),
    };
    recorder = createSetupRecorder(directory,
      (setup) => updatePipeline(directory, token, { setup }), environment, reuse);
  }
  if (reuse && !environment) environment = {
    circom: command("circom", ["--version"], true).trim(),
    ptauSha256: hashFile(path.resolve(root, config.ptauPath)),
  };
  try {
    for (const circuitName of config.circuits) {
      const identity = environment ? buildIdentity(root, circuitName, environment.ptauSha256, environment.circom) : null;
      let cached = reuse && identity ? reusableBuild(root, circuitName, identity, undefined, cacheRoot) : null;
      if (cached && env.CAMS_REQUIRE_SETUP_METRICS === "1" && !hasSetupMetrics(cached, circuitName)) cached = null;
      if (cached) {
        if (recorder) recorder.reuse(circuitName, cached);
        console.log("Reused verified artifacts: " + circuitName);
        continue;
      }
      const result = build({ ...config, circuitName, projectRoot: root, command });
      if (recorder) recorder.record(result);
      if (identity) saveBuild(root, circuitName, identity, result.artifacts,
        env.CAMS_SETUP_RUN_DIR ? path.join(env.CAMS_SETUP_RUN_DIR, "run.json") : null, cacheRoot, result.metrics);
      console.log("Built " + circuitName + ": " + result.metrics.constraints + " constraints");
    }
    if (recorder) recorder.finish();
  } catch (error) {
    if (recorder) recorder.finish(error.message);
    throw error;
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Circuit build failed:", error.message);
    process.exit(1);
  });
}

module.exports = { buildOneCircuit, parseArgs, main };
