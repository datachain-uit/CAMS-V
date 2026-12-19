"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { hashFile } = require("./circuitSetup");
const { buildIdentity, reusableBuild } = require("./circuitBuildState");
const { readApprovalProfile } = require("./approvalProfile");

function matchesBaseline(
  root,
  manifest,
  { measured, warmup, ptauSha256, circom },
) {
  const c = manifest.config ?? {},
    s = manifest.summary ?? {},
    runtime = manifest.runtime ?? {};
  if (
    manifest.mode !== "C" ||
    manifest.status !== "COMPLETED" ||
    manifest.voteStatus !== "COMPLETED" ||
    manifest.setup?.status !== "COMPLETED" ||
    manifest.chain?.network !== "localhost" ||
    c.registeredVoters !== 1000 ||
    c.merkleDepth !== 10 ||
    c.numCandidates !== 2 ||
    c.numSelections !== 1 ||
    c.acceptanceThreshold !== 2 ||
    c.totalTrustees !== 3 ||
    c.decryptionThreshold !== 2 ||
    manifest.planned?.measuredBallots !== measured ||
    manifest.planned?.warmupBallots !== warmup ||
    s.measuredAttempts !== measured ||
    s.measuredAccepted !== measured ||
    s.accepted !== measured + warmup ||
    s.failed !== 0 ||
    s.submission?.submittedSignatures?.count !== measured ||
    s.submission?.submittedSignatures?.mean !== 2 ||
    s.submission?.calldataBytes?.count !== measured ||
    manifest.setup.environment?.ptauSha256 !== ptauSha256 ||
    manifest.setup.environment?.circom !== circom ||
    runtime.node !== process.version ||
    runtime.cpu !== os.cpus()[0]?.model ||
    runtime.logicalCpus !== os.cpus().length ||
    JSON.stringify(c.approvalProfile) !==
      JSON.stringify(readApprovalProfile(root, 3))
  )
    return false;
  for (const name of ["hardhat", "snarkjs"]) {
    const version = JSON.parse(
      fs.readFileSync(path.join(root, "node_modules", name, "package.json")),
    ).version;
    if (runtime[name] !== version) return false;
  }
  const hashes = manifest.provenance?.sha256 ?? {};
  // In particular, do not silently reuse a baseline from older instrumentation.
  for (const required of [
    "test/vote.js",
    "utils/voteRun.js",
    "test/vote_modules/submit.js",
    "contracts/E_Voting.sol",
    "hardhat.config.js",
  ])
    if (!hashes[required]) return false;
  try {
    for (const [file, hash] of Object.entries(hashes))
      if (hashFile(path.join(root, file)) !== hash) return false;
    for (const name of [
      "VoteProofCombined",
      "PartialDecryption",
      "TallyValidity",
    ]) {
      const identity = buildIdentity(root, name, ptauSha256, circom);
      const entry = reusableBuild(root, name, identity);
      if (
        !entry ||
        JSON.stringify(entry.artifacts) !==
          JSON.stringify(manifest.setup.artifacts[name])
      )
        return false;
    }
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  return true;
}

function findBaseline(root, context) {
  for (const expDir of ["E1", "TN1"]) {
    const directory = path.join(root, "data/experiments", expDir, "BASE");
    if (!fs.existsSync(directory)) continue;
    for (const name of fs.readdirSync(directory).sort().reverse()) {
      const file = path.join(directory, name, "run.json");
      if (!fs.existsSync(file)) continue;
      const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
      if (
        matchesBaseline(root, manifest, context) &&
        fs.existsSync(path.join(path.dirname(file), "ballots.csv"))
      )
        return { file, manifest, sha256: hashFile(file) };
    }
  }
  return null;
}

module.exports = { matchesBaseline, findBaseline };
