"use strict";

// This is a disposable index of the CURRENT artifacts, not an experiment result.
// Reuse requires matching compiler, ceremony, builder, transitive circuit sources
// and every generated artifact. No historical setup timing is reused.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { hashFile } = require("./circuitSetup");

function buildIdentity(root, circuitName, ptauSha256, circom) {
  const sources = new Map();
  function visit(file) {
    file = path.resolve(file);
    if (sources.has(file)) return;
    const source = fs.readFileSync(file, "utf8");
    sources.set(file, hashFile(file));
    for (const match of source.matchAll(/\binclude\s+"([^"]+)"\s*;/g)) {
      const candidate = [path.dirname(file), path.join(root, "node_modules"), path.join(root, "circuits")]
        .map((dir) => path.resolve(dir, match[1])).find((name) => fs.existsSync(name));
      if (!candidate) throw new Error("Cannot resolve circuit include: " + match[1]);
      visit(candidate);
    }
  }
  visit(path.join(root, "circuits", circuitName + ".circom"));
  const inputs = {
    circom, ptauSha256,
    snarkjs: JSON.parse(fs.readFileSync(path.join(root, "node_modules/snarkjs/package.json"))).version,
    sources: Object.fromEntries([...sources].map(([file, hash]) => [path.relative(root, file), hash]).sort()),
    builder: Object.fromEntries(["scripts/circom.js", "utils/verifierSource.js", "utils/circuitSetup.js"]
      .map((file) => [file, hashFile(path.join(root, file))])),
  };
  return { key: crypto.createHash("sha256").update(JSON.stringify(inputs)).digest("hex"), inputs };
}

function readBuildState(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, "data/circuit_build_state.json"), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

function reusableBuild(root, circuitName, identity, state = readBuildState(root)) {
  const entry = state[circuitName];
  if (!entry || entry.identity.key !== identity.key) return null;
  try {
    const hashes = Object.entries(entry.artifacts.sha256);
    if (hashes.length < 7) return null;
    for (const [relative, expected] of hashes) {
      if (hashFile(path.join(root, relative)) !== expected) return null;
    }
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  return entry;
}

function saveBuild(root, circuitName, identity, artifacts, sourceRun) {
  const state = readBuildState(root);
  const entry = { identity, artifacts, sourceRun: sourceRun ?? null, builtAt: new Date().toISOString() };
  state[circuitName] = entry;
  const file = path.join(root, "data/circuit_build_state.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + "." + crypto.randomUUID() + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2) + "\n", { flag: "wx" });
  fs.renameSync(temporary, file);
  return entry;
}

module.exports = { buildIdentity, readBuildState, reusableBuild, saveBuild };
