#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { getNetworkInfo } = require("../utils/networkInfo");
const ROOT = path.resolve(__dirname, "..");
const BASELINE = path.join(ROOT, "Baseline/run_baselines.js");

function parse(argv) {
  let hardfork = "amsterdam",
    target = null;
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--hardfork") hardfork = argv[++i];
    else if (
      [
        "--tn1",
        "--tn2",
        "--tn3",
        "--tn3-all",
        "--tn3-security",
        "--baseline",
      ].includes(argv[i])
    ) {
      if (target) throw new Error("Select one experiment group or --baseline");
      target = argv[i].slice(2);
    } else args.push(argv[i]);
  }
  if (!["osaka", "amsterdam"].includes(hardfork))
    throw new Error("--hardfork must be osaka or amsterdam");
  if (!target)
    throw new Error(
      "Select --tn1, --tn2, --tn3, --tn3-all, --tn3-security or --baseline",
    );
  if (target === "baseline" && args.includes("--output"))
    throw new Error(
      "Baseline output is automatically isolated in LocalNode/results",
    );
  return { hardfork, target, args };
}

function assertPortFree() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", () =>
      reject(
        new Error(
          "Port 8545 is already in use. Stop the existing node before using this launcher.",
        ),
      ),
    );
    server.listen(8545, "127.0.0.1", () => server.close(resolve));
  });
}

async function waitForNode(child) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error("Hardhat node exited during startup; inspect node.log");
    try {
      const info = await getNetworkInfo();
      if (info.chainId !== "0x7a69" || !info.instanceId)
        throw new Error("Unexpected node");
      return info;
    } catch (_) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error("Hardhat node did not start; inspect node.log");
}

async function main() {
  const { hardfork, target, args } = parse(process.argv.slice(2));
  const hardhat = path.join(
    __dirname,
    "node_modules/hardhat/internal/cli/bootstrap.js",
  );
  if (!fs.existsSync(hardhat))
    throw new Error("Run npm ci in LocalNode first");
  if (target === "baseline" && !fs.existsSync(BASELINE))
    throw new Error("Baseline runner not found: " + BASELINE);
  await assertPortFree();
  const id =
    new Date().toISOString().replace(/[-:.]/g, "") +
    "_" +
    crypto.randomBytes(4).toString("hex");
  const dir = path.join(__dirname, "results", `${id}_${hardfork}_${target}`);
  fs.mkdirSync(dir, { recursive: true });
  const nodeLog = fs.openSync(path.join(dir, "node.log"), "w");
  const node = spawn(
    process.execPath,
    [hardhat, "node", "--hostname", "127.0.0.1"],
    {
      cwd: __dirname,
      env: { ...process.env, CAMS_TEST_HARDFORK: hardfork },
      stdio: ["ignore", nodeLog, nodeLog],
    },
  );
  fs.closeSync(nodeLog);
  let work = null;
  const stop = () => {
    if (work && work.exitCode === null) work.kill("SIGINT");
    if (node.exitCode === null) node.kill("SIGINT");
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const info = await waitForNode(node);
    const configFile = path.join(__dirname, "hardhat.config.js");
    const network = {
      ...info,
      hardfork,
      hardforkEvidence:
        "Explicitly configured by this launcher for its own local node",
      nodeConfigSha256: crypto
        .createHash("sha256")
        .update(fs.readFileSync(configFile))
        .digest("hex"),
      hardhatVersion: require("./node_modules/hardhat/package.json").version,
      experimental: hardfork === "amsterdam",
      transactionGasLimit: hardfork === "amsterdam" ? 80000000 : null,
      timestamp: new Date().toISOString(),
    };
    const networkFile = path.join(dir, "network.json");
    fs.writeFileSync(networkFile, JSON.stringify(network, null, 2) + "\n");
    console.log(
      `Network: ${hardfork} (Hardhat ${network.hardhatVersion}); metadata: ${networkFile}`,
    );
    let program = path.join(ROOT, "run_experiments.js");
    let pass = [`--${target}`, ...args];
    if (target === "baseline") {
      program = BASELINE;
      pass = [...args];
      pass.push("--output", path.join(dir, "baseline"));
    }
    console.log(`Running ${target}; node and log are isolated in ${dir}`);
    const childEnv = {
      ...process.env,
      CAMS_NETWORK_FILE: networkFile,
      CAMS_LOCAL_ADVANCE_TIME: "1",
    };
    if (hardfork === "amsterdam" && target !== "baseline")
      childEnv.CAMS_LOCAL_GAS_LIMIT = "80000000";
    else delete childEnv.CAMS_LOCAL_GAS_LIMIT;
    if (hardfork === "amsterdam" && target === "baseline") {
      childEnv.CAMS_BASELINE_GAS_LIMIT = "80000000";
      const preload = path.join(__dirname, "baselineGas.js");
      if (/\s/.test(preload))
        throw new Error("Baseline preload path must not contain spaces");
      childEnv.NODE_OPTIONS =
        `${childEnv.NODE_OPTIONS || ""} --require=${preload}`.trim();
    }
    work = spawn(process.execPath, [program, ...pass], {
      cwd: ROOT,
      env: childEnv,
      stdio: "inherit",
    });
    const outcome = await new Promise((resolve, reject) => {
      work.once("error", reject);
      work.once("exit", (code, signal) => resolve({ code, signal }));
    });
    fs.writeFileSync(
      path.join(dir, "outcome.json"),
      JSON.stringify({ target, hardfork, ...outcome }, null, 2) + "\n",
    );
    if (outcome.code !== 0)
      throw new Error(
        `${target} failed or was interrupted; results are retained`,
      );
  } finally {
    stop();
    if (node.exitCode === null && node.signalCode === null)
      await new Promise((resolve) => {
        node.once("exit", resolve);
        setTimeout(resolve, 3000).unref();
      });
  }
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { parse };
