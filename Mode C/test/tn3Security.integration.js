"use strict";

// Real proofs, contracts and an offline IPFS daemon in a temporary checkout.
// Existing RPC/IPFS services and TN1/TN2/TN3 results are not used or changed.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn, execFileSync } = require("node:child_process");
const { isSourceFile } = require("../../utils/experimentWorkspace");
const repo = path.resolve(__dirname, "../..");
const digest = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

async function main() {
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "camsv-security-integration-"),
  );
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  const evidence = path.join(repo, "data/verification/TN3_SECURITY", stamp);
  fs.mkdirSync(evidence, { recursive: true });
  const log = fs.openSync(path.join(evidence, "integration.log"), "wx");
  const children = [];
  const environment = {
    ...process.env,
    HARDHAT_DISABLE_TELEMETRY_PROMPT: "true",
  };
  for (const key of Object.keys(environment))
    if (key.startsWith("CAMS_")) delete environment[key];
  const report = {
    kind: "DEVELOPMENT_INTEGRATION_TEST",
    startedAt: new Date().toISOString(),
    originalCommit: execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repo,
      encoding: "utf8",
    }).trim(),
    originalSourceDirty: Boolean(
      execFileSync(
        "git",
        [
          "status",
          "--porcelain",
          "--",
          ":(top)",
          ":(top,exclude)data/results",
        ],
        {
          cwd: repo,
          encoding: "utf8",
        },
      ).trim(),
    ),
    scratch,
    status: "RUNNING",
    realProofs: true,
    realContracts: true,
    realIPFS: true,
    endpointOverrides: {
      rpc: "http://127.0.0.1:18545",
      ipfs: "http://127.0.0.1:18546",
    },
    note: "Isolated development verification. This is not a final experiment from a committed production source.",
    sourceSha256: {},
  };
  const save = () =>
    fs.writeFileSync(
      path.join(evidence, "verification.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  function command(executable, args, options = {}) {
    fs.writeSync(log, `\n$ ${executable} ${args.join(" ")}\n`);
    return new Promise((resolve, reject) => {
      const child = spawn(executable, args, {
        cwd: scratch,
        env: environment,
        stdio: ["ignore", log, log],
        ...options,
      });
      child.once("error", reject);
      child.once("exit", (code, signal) =>
        code === 0
          ? resolve()
          : reject(
              new Error(`${args[0] ?? executable} exited ${code ?? signal}`),
            ),
      );
    });
  }
  async function ready(url, options, label, child) {
    for (let i = 0; i < 120; i++) {
      if (child.exitCode !== null)
        throw new Error(label + " stopped before becoming ready");
      try {
        const response = await fetch(url, {
          ...options,
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) return;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(label + " did not start");
  }
  function service(executable, args, options = {}) {
    const child = spawn(executable, args, {
      cwd: scratch,
      env: environment,
      stdio: ["ignore", log, log],
      ...options,
    });
    children.push(child);
    child.on("error", (error) => fs.writeSync(log, error.stack + "\n"));
    return child;
  }
  try {
    const listed = execFileSync(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
      { cwd: repo, encoding: "utf8" },
    );
    for (const file of [...new Set(listed.split("\0").filter(Boolean))]) {
      if (
        !(isSourceFile(file) || file === ".gitignore") ||
        !fs.existsSync(path.join(repo, file))
      )
        continue;
      const target = path.join(scratch, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(
        path.join(repo, file),
        target,
        fs.constants.COPYFILE_FICLONE,
      );
      report.sourceSha256[file] = digest(path.join(repo, file));
    }
    for (const mode of ["A", "B", "C"]) {
      const root = path.join(scratch, "Mode " + mode);
      fs.mkdirSync(path.join(root, "data"), { recursive: true });
      fs.symlinkSync(
        path.join(repo, "Mode " + mode, "node_modules"),
        path.join(root, "node_modules"),
        "dir",
      );
      for (const name of [
        "voter_data_for_db_1000.json",
        "voter_secrets_for_script_1000.json",
      ])
        fs.copyFileSync(
          path.join(repo, "Mode " + mode, "data", name),
          path.join(root, "data", name),
        );
      for (const [name, before, after] of [
        [
          "hardhat.config.js",
          "http://127.0.0.1:8545",
          report.endpointOverrides.rpc,
        ],
        [
          "utils/ipfs.js",
          "http://127.0.0.1:5001",
          report.endpointOverrides.ipfs,
        ],
      ]) {
        const file = path.join(root, name),
          source = fs.readFileSync(file, "utf8");
        if (!source.includes(before))
          throw new Error("Cannot apply test endpoint: " + file);
        fs.writeFileSync(file, source.replace(before, after));
      }
    }
    fs.mkdirSync(path.join(scratch, "Mode B/circuits"), { recursive: true });
    fs.symlinkSync(
      path.join(repo, "Mode B/circuits/powersOfTau28_hez_final_17.ptau"),
      path.join(scratch, "Mode B/circuits/powersOfTau28_hez_final_17.ptau"),
    );
    fs.mkdirSync(path.join(scratch, "data"), { recursive: true });
    fs.symlinkSync(
      path.join(repo, "data/circuit-cache"),
      path.join(scratch, "data/circuit-cache"),
      "dir",
    );
    // A separate temporary Git repository lets the real runner freeze its source.
    await command("git", ["init", "-q"]);
    fs.appendFileSync(path.join(scratch, ".git/info/exclude"), "\n**/node_modules\n");
    await command("git", ["add", "-f", "--", ...Object.keys(report.sourceSha256)]);
    await command("git", [
      "-c",
      "user.name=CAMS-V test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "-qm",
      "Isolated TN3 security integration fixture",
    ]);
    const ipfsEnv = {
      ...environment,
      IPFS_PATH: path.join(scratch, "data/ipfs-test"),
    };
    await command("ipfs", ["init", "--profile=test"], { env: ipfsEnv });
    await command(
      "ipfs",
      ["config", "Addresses.API", "/ip4/127.0.0.1/tcp/18546"],
      { env: ipfsEnv },
    );
    await command(
      "ipfs",
      ["config", "Addresses.Gateway", "/ip4/127.0.0.1/tcp/18547"],
      { env: ipfsEnv },
    );
    const ipfs = service("ipfs", ["daemon", "--offline"], { env: ipfsEnv });
    await ready(
      report.endpointOverrides.ipfs + "/api/v0/version",
      { method: "POST" },
      "IPFS",
      ipfs,
    );
    const hardhatLog = fs.openSync(path.join(scratch, "data/hardhat.log"), "w");
    const hardhat = service(
      process.execPath,
      [
        path.join(
          repo,
          "Mode C/node_modules/hardhat/internal/cli/bootstrap.js",
        ),
        "node",
        "--hostname",
        "127.0.0.1",
        "--port",
        "18545",
      ],
      { cwd: path.join(scratch, "Mode C"), stdio: ["ignore", hardhatLog, hardhatLog] },
    );
    fs.closeSync(hardhatLog);
    await ready(
      report.endpointOverrides.rpc,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_chainId",
          params: [],
        }),
      },
      "Hardhat",
      hardhat,
    );
    save();
    console.log("Isolated integration test started. Evidence: " + evidence);
    await command(process.execPath, ["run_experiments.js", "--e3-security"]);
    const groups = path.join(scratch, "data/batches/E3_SECURITY");
    const batchId = fs.readdirSync(groups)[0];
    const outcomes = JSON.parse(
      fs.readFileSync(path.join(groups, batchId, "outcomes.json")),
    );
    if (
      outcomes.length !== 3 ||
      outcomes.some((item) => item.status !== "COMPLETED")
    )
      throw new Error("Not all three integration jobs completed");
    const review = path.join(scratch, "data/exports/E3_SECURITY", batchId);
    fs.cpSync(review, path.join(evidence, "review"), { recursive: true });
    for (const item of outcomes) {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(scratch, item.manifestPath)),
      );
      if (Object.keys(manifest.setup.reused ?? {}).length !== 3)
        throw new Error("Integration unexpectedly rebuilt a circuit");
    }
    report.batchId = batchId;
    report.jobs = outcomes.map(({ mode, scenario, status }) => ({
      mode,
      scenario,
      status,
    }));
    report.status = "PASS";
  } catch (error) {
    report.status = "FAIL";
    report.error = error.stack;
    throw error;
  } finally {
    for (const child of children)
      if (child.exitCode === null) child.kill("SIGTERM");
    await Promise.all(
      children.map((child) =>
        child.exitCode !== null
          ? Promise.resolve()
          : new Promise((resolve) => {
              child.once("exit", resolve);
              setTimeout(() => {
                if (child.exitCode === null) child.kill("SIGKILL");
                resolve();
              }, 3000).unref();
            }),
      ),
    );
    report.finishedAt = new Date().toISOString();
    save();
    fs.closeSync(log);
    // Test credentials and isolated services remain only in the temporary directory.
    // Remove the scratch directory only after a successful test and copied evidence.
    if (report.status === "PASS")
      fs.rmSync(scratch, { recursive: true, force: true });
    console.log("Integration " + report.status + ": " + evidence);
  }
}
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { main };
