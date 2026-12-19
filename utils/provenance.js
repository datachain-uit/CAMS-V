"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function gitInfo(root, env = process.env) {
  if (env.CAMS_SOURCE_PROVENANCE) {
    const file = path.resolve(env.CAMS_SOURCE_PROVENANCE);
    const snapshot = JSON.parse(fs.readFileSync(file, "utf8"));
    const workspace = path.resolve(path.dirname(file), snapshot.workspace);
    const relative = path.relative(workspace, root);
    if (
      relative === ".." ||
      relative.startsWith(".." + path.sep) ||
      path.isAbsolute(relative)
    ) {
      throw new Error("Batch provenance does not belong to this workspace");
    }
    if (!snapshot.git?.commit || !snapshot.source?.sha256) {
      throw new Error("Invalid batch source provenance");
    }
    return {
      commit: snapshot.git.commit,
      dirty: snapshot.git.dirty,
      source: "BATCH_SNAPSHOT",
      snapshotSha256: snapshot.source.sha256,
    };
  }
  try {
    const run = (args) =>
      execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    return {
      commit: run(["rev-parse", "HEAD"]),
      dirty: Boolean(
        run([
          "status",
          "--porcelain",
          "--untracked-files=all",
          "--",
          ":(top)",
          ":(top,exclude)data/results",
        ]),
      ),
    };
  } catch {
    return { commit: null, dirty: null };
  }
}

module.exports = { gitInfo };
