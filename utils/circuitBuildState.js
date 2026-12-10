"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const SETUP_COLUMNS = [
  "circuit", "compile_time_s", "compile_size_mb", "zkey_time_s", "zkey_size_mb",
  "export_time_s", "export_size_mb", "total_time_s", "total_size_mb", "constraints",
];
function hasSetupMetrics(entry, circuitName) {
  const metrics = entry?.metrics;
  return metrics?.circuit === circuitName && SETUP_COLUMNS.slice(1).every(
    (field) => Number.isFinite(metrics[field]) && metrics[field] >= 0,
  ) && Number.isInteger(metrics.constraints);
}
const hashFile = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function buildIdentity(root, circuitName, ptauSha256, circom) {
  const sources = new Map();
  function visit(file) {
    file = path.resolve(file);
    if (sources.has(file)) return;
    const source = fs.readFileSync(file, "utf8");
    sources.set(file, hashFile(file));
    for (const match of source.matchAll(/\binclude\s+"([^"]+)"\s*;/g)) {
      const candidate = [
        path.dirname(file),
        path.join(root, "node_modules"),
        path.join(root, "circuits"),
      ]
        .map((dir) => path.resolve(dir, match[1]))
        .find((name) => fs.existsSync(name));
      if (!candidate)
        throw new Error("Cannot resolve circuit include: " + match[1]);
      visit(candidate);
    }
  }
  visit(path.join(root, "circuits", circuitName + ".circom"));
  const inputs = {
    schemaVersion: 2,
    circom,
    ptauSha256,
    snarkjs: JSON.parse(
      fs.readFileSync(path.join(root, "node_modules/snarkjs/package.json")),
    ).version,
    sources: Object.fromEntries(
      [...sources]
        .map(([file, hash]) => [path.relative(root, file), hash])
        .sort(),
    ),
    builder: Object.fromEntries(
      [
        "scripts/circom.js",
        "utils/verifierSource.js",
        "utils/circuitSetup.js",
        "utils/circuitBuildState.js",
      ].map((file) => [file, hashFile(path.join(root, file))]),
    ),
    sharedBuilder: hashFile(__filename),
  };
  return {
    key: crypto
      .createHash("sha256")
      .update(JSON.stringify(inputs))
      .digest("hex"),
    inputs,
  };
}

function readBuildState(root) {
  try {
    const state = JSON.parse(
      fs.readFileSync(path.join(root, "data/circuit_build_state.json"), "utf8"),
    );
    return state && typeof state === "object" && !Array.isArray(state) ? state : {};
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return {};
    throw error;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + "." + crypto.randomUUID() + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", {
    flag: "wx",
  });
  fs.renameSync(temporary, file);
}

function saveLocal(root, circuitName, entry) {
  const state = readBuildState(root);
  state[circuitName] = entry;
  writeJsonAtomic(path.join(root, "data/circuit_build_state.json"), state);
}

function artifactPaths(name) {
  if (
    !["VoteProofCombined", "PartialDecryption", "TallyValidity"].includes(name)
  )
    throw new Error("Unsupported circuit: " + name);
  const base = `circuits/build/${name}/${name}`;
  return {
    source: `circuits/${name}.circom`,
    generated: [
      `${base}.r1cs`,
      `${base}.sym`,
      `${base}_js/${name}.wasm`,
      `${base}.zkey`,
      `${base}_vkey.json`,
      `contracts/${name}Verifier.sol`,
    ],
  };
}

function validEntry(entry, name, identity) {
  if (entry?.identity?.key !== identity.key || !entry.artifacts?.sha256)
    return false;
  const paths = artifactPaths(name);
  const required = [paths.source, ...paths.generated].sort();
  const actual = Object.keys(entry.artifacts.sha256).sort();
  return (
    JSON.stringify(required) === JSON.stringify(actual) &&
    actual.every((file) => /^[a-f0-9]{64}$/.test(entry.artifacts.sha256[file]))
  );
}

function matchesFiles(directory, files, hashes) {
  try {
    return files.every(
      (file) => hashFile(path.join(directory, file)) === hashes[file],
    );
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

const defaultCache = (root) =>
  process.env.CAMS_CIRCUIT_CACHE_DIR || path.join(root, "data/circuit-cache");

function reusableBuild(
  root,
  circuitName,
  identity,
  state = readBuildState(root),
  cacheRoot = defaultCache(root),
) {
  const paths = artifactPaths(circuitName);
  const local = state[circuitName];
  if (
    validEntry(local, circuitName, identity) &&
    matchesFiles(
      root,
      [paths.source, ...paths.generated],
      local.artifacts.sha256,
    )
  )
    return local;
  let cached;
  try {
    cached = JSON.parse(
      fs.readFileSync(path.join(cacheRoot, identity.key, "entry.json"), "utf8"),
    );
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
  if (
    !/^[a-f0-9-]{36}$/.test(cached?.generation ?? "") ||
    !validEntry(cached, circuitName, identity)
  )
    return null;
  const stored = path.join(cacheRoot, identity.key, cached.generation);
  if (
    !matchesFiles(root, [paths.source], cached.artifacts.sha256) ||
    !matchesFiles(stored, paths.generated, cached.artifacts.sha256)
  )
    return null;
  for (const relative of paths.generated) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(
      path.join(stored, relative),
      target,
      fs.constants.COPYFILE_FICLONE,
    );
  }
  if (!matchesFiles(root, paths.generated, cached.artifacts.sha256))
    return null;
  saveLocal(root, circuitName, cached);
  return cached;
}

function saveBuild(
  root,
  circuitName,
  identity,
  artifacts,
  sourceRun,
  cacheRoot = defaultCache(root),
  metrics = null,
) {
  const origin = sourceRun ? path.resolve(root, sourceRun) : null;
  const entry = {
    identity,
    artifacts,
    sourceRun:
      origin && fs.existsSync(origin) ? fs.realpathSync(origin) : origin,
    builtAt: new Date().toISOString(),
    ...(metrics ? { metrics: { ...metrics } } : {}),
  };
  if (metrics && !hasSetupMetrics(entry, circuitName))
    throw new Error("Cannot cache incomplete setup metrics: " + circuitName);
  const paths = artifactPaths(circuitName);
  if (
    !validEntry(entry, circuitName, identity) ||
    !matchesFiles(root, [paths.source, ...paths.generated], artifacts.sha256)
  )
    throw new Error(
      "Cannot cache incomplete or changed circuit artifacts: " + circuitName,
    );
  const generation = crypto.randomUUID();
  const directory = path.join(cacheRoot, identity.key, generation);
  for (const relative of paths.generated) {
    const target = path.join(directory, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(
      path.join(root, relative),
      target,
      fs.constants.COPYFILE_FICLONE,
    );
  }
  if (!matchesFiles(directory, paths.generated, artifacts.sha256))
    throw new Error("Circuit artifacts changed while caching: " + circuitName);
  const storedEntry = {
    ...entry,
    generation,
  };
  // Keep evidence beside each immutable generation. Rebuilding the same key
  // updates entry.json, but never replaces earlier measurements.
  writeJsonAtomic(path.join(directory, "build.json"), storedEntry);
  if (metrics) fs.writeFileSync(path.join(directory, "circuit_setup_metrics.csv"),
    SETUP_COLUMNS.join(",") + "\n" + SETUP_COLUMNS.map((key) => metrics[key]).join(",") + "\n",
    { flag: "wx" });
  writeJsonAtomic(path.join(cacheRoot, identity.key, "entry.json"), storedEntry);
  saveLocal(root, circuitName, storedEntry);
  return storedEntry;
}

module.exports = { buildIdentity, readBuildState, reusableBuild, saveBuild, hasSetupMetrics };
