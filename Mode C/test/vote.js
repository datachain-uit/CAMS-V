"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { sampleScalar } = require("../../utils/randomScalar");
const { gitInfo: readGitInfo } = require("../../utils/provenance");
const { performance } = require("node:perf_hooks");
const hre = require("hardhat");
const { groth16, wtns } = require("snarkjs");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const { getContract } = require("../configs/blockchain");
const { uploadToIPFS } = require("../utils/ipfs");
const { buildMerkleTree, getMerkleRoot } = require("../utils/merkleUtils");
const {
  hashElectionId,
} = require("../utils/ballot");
const {
  readRunOptions,
  createRun,
  measureAttempt,
} = require("../utils/voteRun");
const { createVoteSubmitter } = require("./vote_modules/submit");
const { buildVotePayload } = require("./vote_modules/ballot");
const { collectApprovals } = require("./vote_modules/collector");
const { startWorkerPool } = require("./vote_modules/worker_pool");
const { readApprovalProfile } = require("../utils/approvalProfile");
const tn3 = require("../utils/tn3Validation");
const { verifySetupArtifacts } = require("../utils/circuitSetup");

const ROOT = path.resolve(__dirname, "..");
const VOTER_DB_FILE = path.join(
  __dirname,
  "../data/voter_data_for_db_1000.json",
);
const VOTER_SECRETS_FILE = path.join(
  __dirname,
  "../data/voter_secrets_for_script_1000.json",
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
const TOTAL_TRUSTEES = 7;
const THRESHOLD = 4;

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
      sampleScalar(babyjub.subOrder, { nonZero: true }),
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
  return readGitInfo(ROOT);
}

async function preflight(votingOrFactory, vkey, babyjub, poseidon, options) {
  if (!Number.isInteger(THRESHOLD) || THRESHOLD < 1 || THRESHOLD > TOTAL_TRUSTEES)
    throw new Error("Invalid THRESHOLD/TOTAL_TRUSTEES");
  const approvalProfile = readApprovalProfile(ROOT, TOTAL_TRUSTEES);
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
  if (Number(await voting.thresholdRequired()) !== THRESHOLD ||
      Number(await voting.trusteeCount()) !== TOTAL_TRUSTEES)
    throw new Error("Configured approval threshold/trustee count differs from election");
  for (let id = 1; id <= TOTAL_TRUSTEES; id++) {
    const { signer } = await getContract(id);
    const address = await signer.getAddress();
    if (!await voting.isTrustee(address) || Number(await voting.trusteeID(address)) !== id)
      throw new Error("Worker signer does not match registered trustee " + id);
  }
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
    throw new Error("Vote runner is not the Mode C admin");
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
      votingStartTimestamp: Number(info.startDate),
      votingEndTimestamp: Number(info.endDate),
      merkleRoot: root,
      electionHash: String(electionHash),
      encryptionKey: [String(x), String(y)],
      acceptanceThreshold: THRESHOLD,
      totalTrustees: TOTAL_TRUSTEES,
      approvalProfile,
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
    path.join(ROOT, "../utils/randomScalar.js"),
    path.join(ROOT, "utils/voteRun.js"),
    path.join(ROOT, "utils/tn3Validation.js"),
    path.join(ROOT, "utils/ballot.js"),
    path.join(ROOT, "utils/voteApproval.js"),
    path.join(ROOT, "utils/approvalProfile.js"),
    path.join(ROOT, "contracts/E_Voting.sol"),
    path.join(ROOT, "hardhat.config.js"),
    ...["collector", "submit", "worker_pool", "ballot"].map((name) => path.join(__dirname, "vote_modules", name + ".js")),
    path.join(__dirname, "trustee_worker.js"),
    path.join(__dirname, "experiment.config.js"),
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

async function waitForTrusteesToDrain(approval, attempt, deadlineMs) {
  let timer;
  try {
    await Promise.race([
      approval.drained,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Trustee drain timeout after ballot " + attempt)),
          Math.max(30000, deadlineMs + 5000));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const options = readRunOptions(process.env, VOTES_TO_SIMULATE);
  const validationPlan = tn3.readPlan(process.env, THRESHOLD, TOTAL_TRUSTEES);
  const submissionMode = process.env.CAMS_SUBMISSION_MODE || "relay";
  if (!["relay", "direct"].includes(submissionMode)) throw new Error("CAMS_SUBMISSION_MODE must be relay or direct");
  if (validationPlan && submissionMode !== "relay") throw new Error("Existing TN3 fault profiles use the CA relay path");
  if (validationPlan && (NUM_CANDIDATES !== 2 || NUM_SELECTIONS !== 1 || options.warmupBallots !== 1 || options.measuredBallots !== validationPlan.measuredAttempts))
    throw new Error("TN3 options do not match the fixed validation plan");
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
    NUM_SELECTIONS + "_T" + THRESHOLD + "_U" + TOTAL_TRUSTEES + "_" + state.config.approvalProfile.scenarioId;
  let sender = voting;
  if (submissionMode === "direct") {
    const index = Number(process.env.CAMS_DIRECT_SENDER_INDEX || TOTAL_TRUSTEES + 2);
    if (!Number.isSafeInteger(index) || index < 1) throw new Error("Direct sender must be a non-admin account");
    const direct = await getContract(index);
    if (!direct.signer) throw new Error("Direct sender account unavailable");
    sender = direct.votingContract.connect(new hre.ethers.NonceManager(direct.signer));
    if ((await direct.signer.getAddress()).toLowerCase() === (await voting.admin()).toLowerCase())
      throw new Error("Direct sender must not be the CA admin");
  }
  state.config.submissionMode = submissionMode;
  state.config.submissionSender = await sender.runner.getAddress();
  const submit = createVoteSubmitter(sender, submissionMode === "direct" ? "submitVoteDirect" : undefined);
  const experiment = state.config.approvalProfile;
  const version = (name) =>
    readJson(path.join(ROOT, "node_modules", name, "package.json")).version;
  if (options.pipelineToken) {
    const reserved = readJson(path.join(ROOT, "data/experiments", options.experimentId, options.scenarioId, options.runId, "run.json"));
    if (JSON.stringify(reserved.config.approvalProfile) !== JSON.stringify(experiment) ||
        reserved.config.acceptanceThreshold !== THRESHOLD || reserved.config.totalTrustees !== TOTAL_TRUSTEES)
      throw new Error("Approval configuration changed after pipeline planning");
    verifySetupArtifacts(ROOT, reserved.setup);
    if (JSON.stringify(reserved.config.validation ?? null) !== JSON.stringify(validationPlan))
      throw new Error("TN3 validation plan changed after pipeline reservation");
  }
  const run = createRun(path.join(ROOT, "data/experiments"), options, {
    ...(validationPlan ? { validation: validationPlan } : {}),
    scope: process.env.CAMS_PIPELINE_SCOPE ?? "BALLOT_ACCEPTANCE",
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
  console.log("Mode C results: " + require("url").pathToFileURL(run.directory).href);
  const validationRecorder = validationPlan ? tn3.createRecorder(run.directory) : null;
  let temporaryDirectory;
  let pool = [];
  let fatalError = null;
  try {
    pool = await startWorkerPool({ count: TOTAL_TRUSTEES, startupTimeoutMs: experiment.workerReadyTimeoutMs });
    temporaryDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), "camsv-mode-c-witness-"),
    );
    for (let i = 0; i < options.measuredBallots + options.warmupBallots; i++) {
      const isWarmup = i < options.warmupBallots;
      const validationStep = validationPlan ? tn3.stepFor(validationPlan, i - options.warmupBallots, isWarmup) : null;
      const approvalConfig = validationStep?.config ?? experiment;
      const countBefore = validationStep ? String(await voting.acceptedVoteCount()) : null;
      const secret = state.eligible[i];
      const voter = state.voterMap.get(String(secret.hashed_key));
      let approval = null;
      const result = await measureAttempt({
        attempt: i + 1,
        isWarmup,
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
          const request = {
            proof: packet.proof,
            publicSignals: packet.publicSignals,
            votePayload: buildVotePayload({
              nullifier: packet.nullifier, hashCipherAll: packet.publicSignals[1], cid,
            }),
          };
          approval = await collectApprovals({ pool, packet: request, threshold: THRESHOLD,
            config: approvalConfig, voteIndex: i, trace: Boolean(validationStep) });
          if (approval.status !== "THRESHOLD_REACHED")
            return { code: 3, reason: "Approval " + approval.status };
          if (validationStep && isWarmup) {
            // Warm every verifier before committing the warm-up nullifier.
            // Otherwise a late trustee could see it used and skip verification.
            await waitForTrusteesToDrain(approval, i + 1, validationPlan.warmupDeadlineMs);
            const replies = approval.trace.filter((event) => event.type === "RESPONSE");
            if (replies.length !== TOTAL_TRUSTEES || replies.some((event) => event.status !== "APPROVED"))
              throw new Error("TN3 NORMAL warm-up did not verify successfully at every trustee");
          }
          return submit(request, approval.signatures, timings);
        },
      });
      if (approval) Object.assign(result.row, {
        approvalStatus: approval.status,
        timeToThresholdMs: approval.timeToThresholdMs,
        approvalElapsedMs: approval.approvalElapsedMs,
        trusteeDetails: JSON.stringify(approval.details),
      });
      // Persist at the OAL boundary; drain late requests before the next ballot.
      run.record(result.row, result.choices);
      if (validationStep && isWarmup && result.row.status !== "ACCEPTED")
        throw new Error("TN3 warm-up failed: " + (result.row.error ?? result.row.status));
      const countAtDecision = validationStep ? String(await voting.acceptedVoteCount()) : null;
      const snapshot = approval ? JSON.stringify([approval.status, approval.signatures, approval.details]) : null;
      if (approval) await waitForTrusteesToDrain(approval, i + 1, Math.max(approvalConfig.deadlineMs, validationPlan?.slowDelayMs ?? 0));
      if (validationStep && !isWarmup) {
        const nullifier = hre.ethers.toBeHex(BigInt(result.row.nullifier), 32);
        const countAfterDrain = String(await voting.acceptedVoteCount());
        const events = await voting.queryFilter(voting.filters.VotePublished());
        const matchingEvents = events.filter((event) => event.args.nullifier.toLowerCase() === nullifier.toLowerCase()).length;
        const check = tn3.validateObservation({ plan: validationPlan, step: validationStep, row: result.row, approval,
          countBefore, countAtDecision, countAfterDrain, matchingEvents,
          nullifierUsed: await voting.isNullifierUsed(nullifier),
          snapshotStable: snapshot === (approval ? JSON.stringify([approval.status, approval.signatures, approval.details]) : null) });
        validationRecorder.record(check);
      }
    }
  } catch (error) {
    fatalError = error.message;
  } finally {
    for (const worker of pool) worker.stop();
    if (temporaryDirectory)
      fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
  let acceptedCountAfter = null;
  try {
    acceptedCountAfter = String(await voting.acceptedVoteCount());
  } catch (error) {
    fatalError ??= "Cannot reconcile accepted count: " + error.message;
  }
  const result = run.finish({ acceptedCountAfter, error: fatalError, validationChecks: validationRecorder?.checks ?? null });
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
  console.log("Results saved: " + require("url").pathToFileURL(run.directory).href);
  if (validationPlan) console.log(`TN3 checks: ${result.validation.summary.passed ?? 0}/${validationPlan.measuredAttempts}; ${result.validation.summary.status}`);
  if ((result.voteStatus ?? result.status) !== "COMPLETED")
    throw new Error(
      result.failureReason + "; results retained in " + run.directory,
    );
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("Mode C vote run failed:", error.stack ?? error.message);
      if (error.cause) console.error("Cause:", error.cause);
      process.exit(1);
    });
}

module.exports = { main, preflight, waitForTrusteesToDrain };
