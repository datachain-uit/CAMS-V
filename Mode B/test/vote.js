"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");
const hre = require("hardhat");
const { groth16, wtns } = require("snarkjs");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const { getContract } = require("../configs/blockchain");
const { uploadToIPFS, fetchBallotFromIPFS } = require("../utils/ipfs");
const { buildMerkleTree, getMerkleRoot } = require("../utils/merkleUtils");
const {
  createVoteSubmitter,
  hashElectionId,
} = require("../utils/ballot");
const {
  readRunOptions,
  createRun,
  measureAttempt,
} = require("../utils/voteRun");
const { verifySetupArtifacts } = require("../utils/circuitSetup");

const ROOT = path.resolve(__dirname, "..");
const VOTER_DB_FILE = path.join(
  __dirname,
  "../data/voter_data_for_db_100000.json",
);
const VOTER_SECRETS_FILE = path.join(
  __dirname,
  "../data/voter_secrets_for_script_100000.json",
);
const DKG_PUBLIC_KEY_PATH = path.join(ROOT, "data/dkgKeys/public_key.json");
const BUILD = path.join(ROOT, "circuits/build/VoteProofCombined");
const WASM_PATH = path.join(
  BUILD,
  "VoteProofCombined_js/VoteProofCombined.wasm",
);
const ZKEY_PATH = path.join(BUILD, "VoteProofCombined.zkey");
const VKEY_PATH = path.join(BUILD, "VoteProofCombined_vkey.json");

const ELECTION_ID = "ELC2026";
const NUM_CANDIDATES = 2;
const NUM_SELECTIONS = 1;
const VOTES_TO_SIMULATE = 101;

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function pickRandomChoices(numCandidates, numSelections) {
  const indices = Array.from({ length: numCandidates }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return indices.slice(0, numSelections);
}

async function encryptVote(
  babyjub,
  publicKeyX,
  publicKeyY,
  numCandidates,
  choices,
) {
  const F = babyjub.F;
  const G = babyjub.Base8;
  const publicKey = [F.e(publicKeyX), F.e(publicKeyY)];
  const messages = Array(numCandidates).fill(0n);
  for (const index of choices) messages[index] = 1n;
  // Preserve the existing experimental encryption procedure.
  const randomness = Array.from(
    { length: numCandidates },
    () =>
      BigInt("0x" + crypto.randomBytes(32).toString("hex")) % babyjub.subOrder,
  );
  const ciphertext = { C1x: [], C1y: [], C2x: [], C2y: [] };
  for (let i = 0; i < numCandidates; i++) {
    const C1 = babyjub.mulPointEscalar(G, randomness[i]);
    const C2 = babyjub.addPoint(
      babyjub.mulPointEscalar(G, messages[i]),
      babyjub.mulPointEscalar(publicKey, randomness[i]),
    );
    ciphertext.C1x.push(F.toObject(C1[0]).toString());
    ciphertext.C1y.push(F.toObject(C1[1]).toString());
    ciphertext.C2x.push(F.toObject(C2[0]).toString());
    ciphertext.C2y.push(F.toObject(C2[1]).toString());
  }
  return { ciphertext, m: messages.map(String), r: randomness.map(String) };
}

async function generateWitnessAndProof(input, witnessFile, detail) {
  try {
    const witnessStart = performance.now();
    try {
      await wtns.calculate(input, WASM_PATH, witnessFile);
    } finally {
      detail.witnessMs = performance.now() - witnessStart;
    }
    const proofStart = performance.now();
    try {
      return await groth16.prove(ZKEY_PATH, witnessFile);
    } finally {
      detail.proofGenerationMs = performance.now() - proofStart;
    }
  } finally {
    fs.rmSync(witnessFile, { force: true });
  }
}

async function sha256(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function gitInfo() {
  try {
    const run = (args) =>
      execFileSync("git", args, {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    return {
      commit: run(["rev-parse", "HEAD"]),
      dirty: Boolean(run(["status", "--porcelain"])),
    };
  } catch {
    return { commit: null, dirty: null };
  }
}

async function preflight(votingOrFactory, vkey, babyjub, poseidon, options) {
  if (NUM_SELECTIONS < 1 || NUM_SELECTIONS > NUM_CANDIDATES)
    throw new Error("Invalid selection rule");
  if (vkey.nPublic !== 6)
    throw new Error("Rebuild VoteProofCombined: expected 6 public signals");
  const voterDb = readJson(VOTER_DB_FILE);
  const secrets = readJson(VOTER_SECRETS_FILE);
  if (
    !Array.isArray(voterDb) ||
    !voterDb[0]?.root ||
    voterDb.length < 3 ||
    !Array.isArray(secrets)
  ) {
    throw new Error("Invalid voter fixture; prepare voters before running");
  }
  const voters = voterDb.slice(1);
  const voterMap = new Map(voters.map((v) => [String(v.hashed_key), v]));
  if (
    voters.some((v) => v.hashed_key == null) ||
    voterMap.size !== voters.length
  ) {
    throw new Error("Voter database contains missing or duplicate credentials");
  }
  const eligible = secrets.filter((s) => voterMap.has(String(s.hashed_key)));
  const planned = options.measuredBallots + options.warmupBallots;
  if (
    eligible.length < planned ||
    new Set(eligible.map((v) => String(v.hashed_key))).size !== eligible.length
  ) {
    throw new Error(
      "Need " +
        planned +
        " distinct eligible voters; fixture has " +
        eligible.length,
    );
  }
  const root = String(voterDb[0].root);
  const tree = buildMerkleTree(
    poseidon,
    voters.map((v) => BigInt(v.hashed_key)),
  );
  if (getMerkleRoot(tree).toString() !== root)
    throw new Error("Fixture root does not match its registered credentials");
  const depth = tree.length - 1;
  const sym = fs.readFileSync(
    path.join(BUILD, "VoteProofCombined.sym"),
    "utf8",
  );
  const compiledDepth = [...sym.matchAll(/,main\.pathElements\[\d+\]$/gm)]
    .length;
  const compiledCandidates = [...sym.matchAll(/,main\.m\[\d+\]$/gm)].length;
  const circuit = fs
    .readFileSync(path.join(ROOT, "circuits/VoteProofCombined.circom"), "utf8")
    .match(/=\s*VotingCircuit\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)\s*;/);
  if (
    compiledDepth !== depth ||
    compiledCandidates !== NUM_CANDIDATES ||
    !circuit ||
    Number(circuit[1]) !== depth ||
    Number(circuit[2]) !== NUM_CANDIDATES ||
    Number(circuit[3]) !== NUM_SELECTIONS
  ) {
    throw new Error(
      "Fixture, vote rule and circuit artifacts disagree; prepare and rebuild the scenario",
    );
  }
  for (const secret of eligible.slice(0, planned)) {
    const proof = voterMap.get(String(secret.hashed_key)).merkle_proof;
    if (
      !proof ||
      proof.path_elements.length !== depth ||
      proof.path_indices.length !== depth
    ) {
      throw new Error("Voter Merkle path does not match circuit depth");
    }
  }
  // Complete synchronous fixture/Merkle work before opening an RPC connection.
  // Large fixtures otherwise leave a previously opened keep-alive socket idle
  // while the event loop cannot process its close notification.
  const voting = typeof votingOrFactory === "function"
    ? await votingOrFactory()
    : votingOrFactory;
  const [
    info,
    electionHash,
    x,
    y,
    count,
    selections,
    acceptedCount,
    network,
    block,
    code,
    admin,
  ] = await Promise.all([
    voting.info(),
    voting.electionHash(),
    voting.epkX(),
    voting.epkY(),
    voting.getCandidateCount(),
    voting.selectionsPerBallot(),
    voting.acceptedVoteCount(),
    voting.runner.provider.getNetwork(),
    voting.runner.provider.getBlock("latest"),
    voting.runner.provider.getCode(await voting.getAddress()),
    voting.admin(),
  ]);
  if (
    code === "0x" ||
    BigInt(info.status) !== 1n ||
    info.electionId !== ELECTION_ID
  ) {
    throw new Error(
      "Deploy/register an active election with the configured election ID first",
    );
  }
  if ((await voting.runner.getAddress()).toLowerCase() !== admin.toLowerCase())
    throw new Error("Vote runner is not the Mode B admin");
  if (BigInt(acceptedCount) !== 0n) {
    throw new Error(
      "Election already contains accepted ballots; deploy/register a fresh election for an independent run",
    );
  }
  const publicKey = readJson(DKG_PUBLIC_KEY_PATH);
  if (
    BigInt(info.merkleRoot) !== BigInt(root) ||
    String(electionHash) !== hashElectionId(poseidon, ELECTION_ID) ||
    BigInt(x) !== BigInt(publicKey.x) ||
    BigInt(y) !== BigInt(publicKey.y) ||
    Number(count) !== NUM_CANDIDATES ||
    Number(selections) !== NUM_SELECTIONS
  ) {
    throw new Error(
      "Fixture, encryption key or ballot rule differs from the active election",
    );
  }
  const pk = [babyjub.F.e(x), babyjub.F.e(y)];
  if (!babyjub.inSubgroup(pk) || (BigInt(x) === 0n && BigInt(y) === 1n))
    throw new Error("Invalid election public key");
  return {
    eligible,
    voterMap,
    root,
    electionHash: String(electionHash),
    x: BigInt(x),
    y: BigInt(y),
    config: {
      registeredVoters: voters.length,
      merkleDepth: depth,
      numCandidates: NUM_CANDIDATES,
      numSelections: NUM_SELECTIONS,
      electionId: ELECTION_ID,
      merkleRoot: root,
      electionHash: String(electionHash),
      encryptionKey: [String(x), String(y)],
      decryptionThreshold: Number(await voting.decryptionThreshold()),
    },
    chain: {
      network: hre.network.name,
      chainId: String(network.chainId),
      votingAddress: await voting.getAddress(),
      codeHash: hre.ethers.keccak256(code),
      blockGasLimit: String(block.gasLimit),
      acceptedCountBefore: String(acceptedCount),
    },
  };
}

async function provenance() {
  const files = [
    __filename,
    path.join(ROOT, "utils/voteRun.js"),
    path.join(ROOT, "utils/ballot.js"),
    path.join(ROOT, "circuits/VoteProofCombined.circom"),
    path.join(ROOT, "circuits/VoterValidity.circom"),
    path.join(ROOT, "circuits/CiphertextValidity.circom"),
    WASM_PATH,
    ZKEY_PATH,
    VKEY_PATH,
    VOTER_DB_FILE,
  ];
  return {
    git: gitInfo(),
    sha256: Object.fromEntries(
      await Promise.all(
        files.map(async (file) => [
          path.relative(ROOT, file),
          await sha256(file),
        ]),
      ),
    ),
  };
}

async function main() {
  const options = readRunOptions(process.env, VOTES_TO_SIMULATE);
  let voting;
  const [babyjub, poseidon] = await Promise.all([
    buildBabyjub(),
    buildPoseidon(),
  ]);
  const vkey = readJson(VKEY_PATH);
  const state = await preflight(async () => {
    const { votingContract, signer } = await getContract();
    voting = votingContract.connect(new hre.ethers.NonceManager(signer));
    return voting;
  }, vkey, babyjub, poseidon, options);
  options.scenarioId ??=
    "N" +
    state.config.registeredVoters +
    "_Q" +
    NUM_CANDIDATES +
    "_S" +
    NUM_SELECTIONS;
  const submit = await createVoteSubmitter(voting, fetchBallotFromIPFS);
  const version = (name) =>
    readJson(path.join(ROOT, "node_modules", name, "package.json")).version;
  if (options.pipelineToken) {
    const reserved = readJson(path.join(ROOT, "data/experiments", options.experimentId, options.scenarioId, options.runId, "run.json"));
    verifySetupArtifacts(ROOT, reserved.setup);
  }
  const run = createRun(path.join(ROOT, "data/experiments"), options, {
    config: state.config,
    chain: state.chain,
    runtime: {
      node: process.version,
      hardhat: version("hardhat"),
      snarkjs: version("snarkjs"),
      cpu: os.cpus()[0]?.model,
      logicalCpus: os.cpus().length,
      memoryBytes: os.totalmem(),
      compilerConfig: hre.config.solidity.compilers,
      ipfsApi: "http://127.0.0.1:5001",
    },
    provenance: await provenance(),
  });
  console.log("Mode B results: " + run.directory);
  let temporaryDirectory;
  let fatalError = null;
  try {
    temporaryDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), "camsv-mode-b-witness-"),
    );
    for (let i = 0; i < options.measuredBallots + options.warmupBallots; i++) {
      const secret = state.eligible[i];
      const voter = state.voterMap.get(String(secret.hashed_key));
      const result = await measureAttempt({
        attempt: i + 1,
        isWarmup: i < options.warmupBallots,
        async prepare(detail) {
          const choices = pickRandomChoices(NUM_CANDIDATES, NUM_SELECTIONS);
          const started = performance.now();
          const { ciphertext, m, r } = await encryptVote(
            babyjub,
            state.x,
            state.y,
            NUM_CANDIDATES,
            choices,
          );
          detail.encryptMs = performance.now() - started;
          const input = {
            sk: String(secret.sk_bjj),
            pathElements: voter.merkle_proof.path_elements,
            pathIndices: voter.merkle_proof.path_indices,
            root: state.root,
            hash_pk: String(secret.hashed_key),
            election_hash: state.electionHash,
            PKx: String(state.x),
            PKy: String(state.y),
            r,
            m,
            ...ciphertext,
          };
          const { proof, publicSignals } = await generateWitnessAndProof(
            input,
            path.join(temporaryDirectory, "vote_" + i + ".wtns"),
            detail,
          );
          return {
            proof,
            publicSignals,
            nullifier: publicSignals[0],
            ciphertext,
            choices,
          };
        },
        async upload(packet) {
          return (
            "ipfs://" + (await uploadToIPFS(JSON.stringify(packet.ciphertext)))
          );
        },
        async submit(packet, cid, timings) {
          return submit(
            packet.proof,
            packet.publicSignals,
            {
              election_id: ELECTION_ID,
              nullifier: packet.nullifier,
              hashCipherAll: packet.publicSignals[1],
              ipfs_cid: cid,
            },
            timings,
          );
        },
      });
      run.record(result.row, result.choices);
    }
  } catch (error) {
    fatalError = error.message;
  } finally {
    if (temporaryDirectory)
      fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
  let acceptedCountAfter = null;
  try {
    acceptedCountAfter = String(await voting.acceptedVoteCount());
  } catch (error) {
    fatalError ??= "Cannot reconcile accepted count: " + error.message;
  }
  const result = run.finish({ acceptedCountAfter, error: fatalError });
  console.log(
    "Run " +
      result.runId +
      ": " +
      (result.voteStatus ?? result.status) +
      "; accepted=" +
      result.summary.accepted +
      ", failed=" +
      result.summary.failed,
  );
  console.log("Results saved: " + run.directory);
  if ((result.voteStatus ?? result.status) !== "COMPLETED")
    throw new Error(
      result.failureReason + "; results retained in " + run.directory,
    );
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("Mode B vote run failed:", error.stack ?? error.message);
      if (error.cause) console.error("Cause:", error.cause);
      process.exit(1);
    });
}

module.exports = { main, preflight };
