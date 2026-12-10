"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

function isSourceFile(file) {
  if (file === "run_experiments.js" || file.startsWith("utils/")) return true;
  if (!/^Mode [ABC]\//.test(file)) return false;
  return (
    !/^Mode [ABC]\/(?:node_modules|data|artifacts|cache)(?:\/|$)/.test(file) &&
    !/^Mode [ABC]\/circuits\/(?:build|inputs)(?:\/|$)/.test(file) &&
    !file.endsWith(".ptau")
  );
}

function hashFile(file) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}

function hashInventory(files) {
  const hash = crypto.createHash("sha256");
  for (const file of Object.keys(files).sort())
    hash.update(file + "\0" + files[file] + "\0");
  return hash.digest("hex");
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
}

function createWorkspace(root, directory, jobs, git) {
  const sourceRoot = path.join(directory, "source");
  const workspaceRoot = path.join(directory, "workspace");
  fs.mkdirSync(sourceRoot);
  const listed = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  const files = {};
  for (const file of [...new Set(listed.split("\0").filter(Boolean))].sort()) {
    if (!isSourceFile(file)) continue;
    // Missing files in a deliberately dirty development snapshot stay missing.
    const from = path.join(root, file);
    if (!fs.existsSync(from)) continue;
    const to = path.join(sourceRoot, file);
    copyFile(from, to);
    files[file] = hashFile(to);
  }
  fs.cpSync(sourceRoot, workspaceRoot, { recursive: true });

  const inputs = {};
  for (const mode of new Set(jobs.map((job) => job.mode))) {
    const original = path.join(root, "Mode " + mode);
    const working = path.join(workspaceRoot, "Mode " + mode);
    fs.mkdirSync(path.join(working, "data"), { recursive: true });
    fs.mkdirSync(path.join(working, "circuits/inputs"), { recursive: true });
    if (fs.existsSync(path.join(original, "node_modules"))) {
      fs.symlinkSync(
        path.join(original, "node_modules"),
        path.join(working, "node_modules"),
        "dir",
      );
    }
    const voters = new Set(
      jobs.filter((job) => job.mode === mode).map((job) => job.scenario.n),
    );
    for (const n of voters) {
      for (const name of [
        `voter_data_for_db_${n}.json`,
        `voter_secrets_for_script_${n}.json`,
      ]) {
        const target = path.join(working, "data", name);
        copyFile(path.join(original, "data", name), target);
        inputs[`Mode ${mode}/data/${name}`] = hashFile(target);
      }
    }
    const results = path.join(original, "data/experiments");
    fs.mkdirSync(results, { recursive: true });
    fs.symlinkSync(results, path.join(working, "data/experiments"), "dir");
  }

  const provenanceFile = path.join(directory, "source.json");
  const provenance = {
    schemaVersion: 1,
    git: { commit: git.commit, dirty: git.dirty },
    source: { directory: "source", sha256: hashInventory(files), files },
    workspace: "workspace",
    inputs,
  };
  fs.writeFileSync(provenanceFile, JSON.stringify(provenance, null, 2) + "\n", {
    flag: "wx",
  });
  return { sourceRoot, workspaceRoot, provenanceFile, provenance };
}

function assertSnapshotUnchanged(snapshot) {
  for (const [file, expected] of Object.entries(
    snapshot.provenance.source.files,
  )) {
    const absolute = path.join(snapshot.sourceRoot, file);
    if (!fs.existsSync(absolute) || hashFile(absolute) !== expected) {
      const error = new Error("Frozen batch source changed: " + file);
      error.code = "CAMS_SOURCE_CHANGED";
      throw error;
    }
  }
}

module.exports = { isSourceFile, createWorkspace, assertSnapshotUnchanged };
