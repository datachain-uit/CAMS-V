"use strict";

// Exercise real cache/build orchestration with small synthetic artifacts.
// No RPC, IPFS, live proving keys, or experiment outputs are touched.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const cache = require("../../utils/circuitBuildState");
const repository = path.resolve(__dirname, "../..");
const name = "VoteProofCombined";
const hash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function write(root, file, content) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function fixture(t, mode = "C") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-circuit-cache-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of ["scripts/circom.js", "utils/verifierSource.js", "utils/circuitSetup.js", "utils/circuitBuildState.js"])
    write(root, file, fs.readFileSync(path.join(repository, `Mode ${mode}`, file)));
  write(root, "circuits/VoteProofCombined.circom", 'include "dep.circom";\ncomponent main = Circuit(10, 2, 1);\n');
  write(root, "circuits/dep.circom", "// dependency version one\n");
  write(root, "node_modules/snarkjs/package.json", JSON.stringify({ version: "0.7.6" }));
  write(root, "powers.ptau", "ceremony one");
  return root;
}

function artifacts(root, tag = "first", circuit = name) {
  const base = `circuits/build/${circuit}/${circuit}`;
  const files = [`${base}.r1cs`, `${base}.sym`, `${base}_js/${circuit}.wasm`, `${base}.zkey`,
    `${base}_vkey.json`, `contracts/${circuit}Verifier.sol`];
  for (const file of files) write(root, file, tag + ":" + file);
  return { publicSignals: 6, sha256: Object.fromEntries([`circuits/${circuit}.circom`, ...files].map((file) => [file, hash(path.join(root, file))])) };
}

function identity(root, compiler = "circom 2.1.6") {
  return cache.buildIdentity(root, name, hash(path.join(root, "powers.ptau")), compiler);
}

test("content identity changes with parameters, transitive sources, compiler, ceremony and builder", (t) => {
  const root = fixture(t);
  const first = identity(root).key;
  for (const file of ["circuits/VoteProofCombined.circom", "circuits/dep.circom", "powers.ptau",
    "scripts/circom.js", "utils/verifierSource.js", "utils/circuitSetup.js", "utils/circuitBuildState.js"]) {
    const old = fs.readFileSync(path.join(root, file));
    fs.appendFileSync(path.join(root, file), "\n// changed\n");
    assert.notEqual(identity(root).key, first, file);
    write(root, file, old);
  }
  assert.notEqual(identity(root, "circom 2.2.0").key, first);
  write(root, "node_modules/snarkjs/package.json", JSON.stringify({ version: "0.7.7" }));
  assert.notEqual(identity(root).key, first);
});

test("cache survives scenario switches and restores artifacts without overwriting circuit source", (t) => {
  const root = fixture(t), shared = path.join(root, "shared-cache");
  const original = fs.readFileSync(path.join(root, `circuits/${name}.circom`), "utf8");
  const a = identity(root), aa = artifacts(root, "A");
  cache.saveBuild(root, name, a, aa, null, shared);
  write(root, `circuits/${name}.circom`, original.replace("10, 2, 1", "14, 2, 1"));
  const b = identity(root), bb = artifacts(root, "B");
  cache.saveBuild(root, name, b, bb, null, shared);
  write(root, `circuits/${name}.circom`, original);
  assert.ok(cache.reusableBuild(root, name, a, undefined, shared));
  assert.equal(hash(path.join(root, `circuits/build/${name}/${name}.zkey`)), aa.sha256[`circuits/build/${name}/${name}.zkey`]);
  assert.equal(fs.readFileSync(path.join(root, `circuits/${name}.circom`), "utf8"), original);
  assert.equal(fs.readdirSync(shared).length, 2);
});

test("identical fresh workspaces reuse complete proving/verifying keys across batches", (t) => {
  const a = fixture(t), b = fixture(t);
  const shared = path.join(a, "shared-cache");
  const key = identity(a), result = artifacts(a);
  const origin = write(a, "data/experiments/TN1/BASE/RUN/run.json", "{}");
  cache.saveBuild(a, name, key, result, origin, shared);
  assert.equal(identity(b).key, key.key);
  const reused = cache.reusableBuild(b, name, identity(b), undefined, shared);
  assert.equal(reused.sourceRun, origin);
  assert.deepEqual(reused.artifacts, result);
  fs.appendFileSync(path.join(b, `circuits/build/${name}/${name}.zkey`), "changed locally");
  assert.ok(cache.reusableBuild(a, name, key, undefined, shared), "workspace writes corrupted another workspace's cache");
  assert.ok(cache.reusableBuild(b, name, key, undefined, shared), "valid shared artifact should repair a changed local artifact");
});

test("corrupt or missing cached artifacts are a miss and incomplete builds cannot be cached", (t) => {
  const root = fixture(t), shared = path.join(root, "shared-cache");
  const key = identity(root), result = artifacts(root);
  cache.saveBuild(root, name, key, result, null, shared);
  const entry = JSON.parse(fs.readFileSync(path.join(shared, key.key, "entry.json")));
  const file = `circuits/build/${name}/${name}.zkey`;
  fs.appendFileSync(path.join(shared, key.key, entry.generation, file), "corrupt");
  assert.equal(cache.reusableBuild(root, name, key, {}, shared), null);
  fs.rmSync(path.join(root, file));
  assert.throws(() => cache.saveBuild(root, name, key, result, null, shared), /incomplete or changed/);
  assert.equal(cache.reusableBuild(root, name, key, undefined, shared), null);
});

for (const mode of ["A", "B", "C"]) {
  test(`Mode ${mode}: a second run and a separate TN reuse artifacts without fabricating setup timings`, async (t) => {
    const root = fixture(t, mode), other = fixture(t, mode), shared = path.join(root, "shared-cache");
    const { main } = require(path.join(repository, `Mode ${mode}/scripts/circom.js`));
    const { reservePipeline, readRunOptions } = require(path.join(repository, `Mode ${mode}/utils/voteRun.js`));
    let builds = 0;
    async function run(projectRoot, id, group, reuse = true) {
      const options = readRunOptions({ CAMS_EXPERIMENT_ID: group, CAMS_SCENARIO_ID: "BASE", CAMS_RUN_ID: id });
      const reservation = reservePipeline(path.join(projectRoot, "data/experiments"), options, {});
      await main({ root: projectRoot, args: [name], env: {
        PTAU: path.join(projectRoot, "powers.ptau"), CAMS_REUSE_CIRCUITS: reuse ? "1" : "0",
        CAMS_SETUP_RUN_DIR: reservation.directory, CAMS_PIPELINE_TOKEN: reservation.token, CAMS_CIRCUIT_CACHE_DIR: shared,
      }, command: () => "circom 2.1.6", build() {
        builds++;
        return { metrics: { circuit: name, compile_time_s: 1, zkey_time_s: 2, export_time_s: 3, constraints: 10 }, artifacts: artifacts(projectRoot, "build-" + builds) };
      } });
      return { directory: reservation.directory, manifest: JSON.parse(fs.readFileSync(path.join(reservation.directory, "run.json"))) };
    }
    const first = await run(root, "SESSION_1", "TN1");
    const second = await run(root, "SESSION_2", "TN1");
    const third = await run(other, "OTHER_BATCH", "TN2");
    assert.equal(builds, 1);
    assert.equal(first.manifest.setup.status, "COMPLETED");
    for (const result of [second, third]) {
      assert.equal(result.manifest.setup.status, "REUSED");
      assert.equal(result.manifest.setup.metricsFile, null);
      assert.equal(fs.existsSync(path.join(result.directory, "circuit_setup_metrics.csv")), false);
      assert.equal(result.manifest.setup.reused[name].sourceRun, path.join(first.directory, "run.json"));
    }
    await run(root, "FORCED_BUILD", "TN1", false);
    assert.equal(builds, 2);
  });
}

test("all TN groups request reuse by default, with an explicit fresh-build override", () => {
  const { makeJobs, parseOptions } = require("../../run_experiments");
  for (const group of ["TN1", "TN2", "TN3"]) {
    const options = parseOptions(["--" + group.toLowerCase(), "--sessions", "1"]);
    for (const job of makeJobs("TEST", [group], null, options)) assert.ok(job.pipelineArgs.includes("--reuse-circuits"));
    for (const job of makeJobs("TEST", [group], null, { ...options, rebuildCircuits: true })) assert.equal(job.pipelineArgs.includes("--reuse-circuits"), false);
  }
  assert.equal(parseOptions(["--rebuild-circuits"]).rebuildCircuits, true);
});

test("mixed reuse records only new circuit timing and verifies every resulting artifact", async (t) => {
  const root = fixture(t), shared = path.join(root, "shared-cache");
  const { main } = require("../scripts/circom");
  const { reservePipeline, readRunOptions } = require("../utils/voteRun");
  const { verifySetupArtifacts } = require("../utils/circuitSetup");
  write(root, "circuits/TallyValidity.circom", 'include "dep.circom";\ncomponent main = Tally(2, 2, 1);\n');
  const built = [];
  async function run(id) {
    const options = readRunOptions({ CAMS_EXPERIMENT_ID: "TN2", CAMS_SCENARIO_ID: "BASE", CAMS_RUN_ID: id });
    const reservation = reservePipeline(path.join(root, "data/experiments"), options, {});
    await main({ root, args: [name, "TallyValidity"], env: {
      PTAU: path.join(root, "powers.ptau"), CAMS_REUSE_CIRCUITS: "1",
      CAMS_CIRCUIT_CACHE_DIR: shared, CAMS_SETUP_RUN_DIR: reservation.directory,
      CAMS_PIPELINE_TOKEN: reservation.token,
    }, command: () => "circom 2.1.6", build({ circuitName }) {
      built.push(circuitName);
      return { metrics: { circuit: circuitName, constraints: 10 }, artifacts: artifacts(root, id, circuitName) };
    } });
    const manifest = JSON.parse(fs.readFileSync(path.join(reservation.directory, "run.json")));
    verifySetupArtifacts(root, manifest.setup);
    return { directory: reservation.directory, setup: manifest.setup };
  }
  await run("C23");
  write(root, "circuits/TallyValidity.circom", 'include "dep.circom";\ncomponent main = Tally(3, 2, 1);\n');
  const result = await run("C35");
  assert.deepEqual(built, [name, "TallyValidity", "TallyValidity"]);
  assert.equal(result.setup.status, "PARTIALLY_MEASURED");
  const csv = fs.readFileSync(path.join(result.directory, "circuit_setup_metrics.csv"), "utf8").trim().split("\n");
  assert.equal(csv.length, 2);
  assert.match(csv[1], /^TallyValidity,/);
});

test("malformed cache metadata falls back to building", (t) => {
  const root = fixture(t), shared = path.join(root, "shared-cache"), key = identity(root);
  write(root, "data/circuit_build_state.json", "null");
  write(shared, `${key.key}/entry.json`, "null");
  assert.equal(cache.reusableBuild(root, name, key, undefined, shared), null);
});
