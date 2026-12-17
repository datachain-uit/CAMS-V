#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = __dirname;
const manifest = require("./artifacts.json");
const [command, sourceArg] = process.argv.slice(2);
if (
  !["check", "import"].includes(command) ||
  (command === "import" && !sourceArg)
) {
  console.error(
    "Usage: node Baseline/artifacts.js check | import <existing-projects-root>",
  );
  process.exit(1);
}

function checksum(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  const buffer = Buffer.alloc(1024 * 1024);
  try {
    let count;
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0)
      hash.update(buffer.subarray(0, count));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

let failed = false;
for (const item of manifest.files) {
  const target = path.join(root, item.path);
  const input =
    command === "import"
      ? path.join(path.resolve(sourceArg), item.legacyPath)
      : target;
  try {
    if (
      fs.statSync(input).size !== item.bytes ||
      checksum(input) !== item.sha256
    )
      throw new Error("size or SHA-256 mismatch");
    if (command === "import" && path.resolve(input) !== path.resolve(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(input, target);
    }
    console.log(`OK ${item.path}`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${item.path}: ${error.message}`);
  }
}
if (failed) process.exitCode = 1;
