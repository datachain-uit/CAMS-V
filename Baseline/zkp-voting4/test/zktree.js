

//   calculateMerkleRootAndZKProof,
// } = require("zk-merkle-tree");

//   const providerUrl = "http://127.0.0.1:8545/";

//       const cd1 = await calculateMerkleRootAndZKProof(

//       `Tally timing: fetch=${t7 - t6}ms decrypt=${t8 - t7}ms count=${

//   // calculateMerkleRootAndZKProof, // ❌ KHÔNG DÙNG – GIẢ PROOF
// } = require("zk-merkle-tree");

//   const providerUrl = "http://127.0.0.1:8545/";

// describe("ZKTree Smart contract benchmark (fake proof)", () => {

//     // ⭐ bật benchmark mode
//     await zktreevote.setBenchmarkMode(true);

//       // ===== FAKE PROOF (GIỮ LOG TIMING) =====

//       `Tally timing: fetch=${t7 - t6}ms decrypt=${t8 - t7}ms count=${

const { mimcSpongecontract } = require("circomlibjs");
const { ethers } = require("hardhat");
const {
  generateCommitment,
  calculateMerkleRootAndZKProof,
} = require("zk-merkle-tree");
const {
  getRandomBallot,
  generateRSAKeyPair,
  decryptAllBallots,
  encryptMessage,
  calcVoteCount,
  convertGasToUsd,
} = require("./utils.js");
const fs = require("fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
const { performance } = require("perf_hooks");

const SEED = "mimcsponge";
const TREE_LEVELS = 20;
const CANDIDATES = 2;
const REGISTERED_VOTERS = Number(process.env.BASELINE_REGISTERED_VOTERS ?? 1000);
const ITERATIONS = Number(process.env.BASELINE_BALLOTS ?? REGISTERED_VOTERS);
if (!Number.isInteger(REGISTERED_VOTERS) || REGISTERED_VOTERS < 1 ||
    REGISTERED_VOTERS > 2 ** TREE_LEVELS || !Number.isInteger(ITERATIONS) ||
    ITERATIONS < 1 || ITERATIONS > REGISTERED_VOTERS) {
  throw new Error("Require 1 <= BASELINE_BALLOTS <= BASELINE_REGISTERED_VOTERS <= 2^20");
}
const RUN_ID = new Date().toISOString().replace(/[-:.]/g, "") + "_" + randomUUID().slice(0, 8);
const DATA_DIR = process.env.BASELINE_DATA_DIR
  ? path.resolve(process.env.BASELINE_DATA_DIR)
  : path.join(process.cwd(), "data", "experiments", "BASELINE", RUN_ID);
const run = {
  runId: RUN_ID,
  status: "RUNNING",
  startedAt: new Date().toISOString(),
  registeredCredentials: REGISTERED_VOTERS,
  measuredBallots: ITERATIONS,
  warmupBallots: 0,
  candidates: CANDIDATES,
  selections: 1,
  merkleDepth: TREE_LEVELS,
  registrationOrder: "ALL_BEFORE_VOTING",
};
const saveRun = () => fs.writeFileSync(path.join(DATA_DIR, "run.json"), JSON.stringify(run, null, 2) + "\n");

async function createSigner1() {
  const providerUrl = process.env.BASELINE_RPC_URL || "http://127.0.0.1:8545/";
  const provider = ethers.providers.getDefaultProvider(providerUrl);
  const signer = provider.getSigner();
  signer._isSigner = true;
  signer._index = 0;
  signer._address = null;
  return signer;
}

describe("ZKTree Smart contract test", () => {
  let zktreevote;

  before(async () => {
    const signer = await createSigner1();
    const build = await require("hardhat").artifacts.getBuildInfo("contracts/ZKTreeVote.sol:ZKTreeVote");
    assert.ok(build, "Compile the baseline before running it");
    assert.equal(build.solcVersion, "0.8.20", "Recompile with Solidity 0.8.20");
    assert.equal(build.input.settings.optimizer.enabled, true);
    assert.equal(build.input.settings.optimizer.runs, 200);
    assert.equal(build.input.settings.optimizer.details.yul, false);
    assert.equal(build.input.settings.evmVersion, "paris");
    run.compiler = { version: build.solcVersion, optimizer: build.input.settings.optimizer,
      evmVersion: build.input.settings.evmVersion };

    const MiMCSponge = new ethers.ContractFactory(
      mimcSpongecontract.abi,
      mimcSpongecontract.createCode(SEED, 220),
      signer,
    );
    const mimcsponge = await MiMCSponge.deploy();

    const Verifier = await ethers.getContractFactory("Verifier", signer);
    const verifier = await Verifier.deploy();

    const ZKTreeVote = await ethers.getContractFactory("ZKTreeVote", signer);
    zktreevote = await ZKTreeVote.deploy(
      TREE_LEVELS,
      mimcsponge.address,
      verifier.address,
      CANDIDATES,
    );
    await zktreevote.deployed();
    assert.equal(await zktreevote.benchmarkMode(), false, "Proof verification must remain enabled");

    if (fs.existsSync(DATA_DIR)) throw new Error("Result directory already exists: " + DATA_DIR);
    fs.mkdirSync(DATA_DIR, { recursive: true });
    saveRun();
    console.log("Baseline results: " + DATA_DIR);

    if (!fs.existsSync(path.join(DATA_DIR, "data_voter_registration.csv"))) {
      fs.writeFileSync(
        path.join(DATA_DIR, "data_voter_registration.csv"),
        "Iteration,Time(ms),Gas,GasUSD\n",
        "utf8",
      );
    }

    if (!fs.existsSync(path.join(DATA_DIR, "data_proof_generation.csv"))) {
      fs.writeFileSync(
        path.join(DATA_DIR, "data_proof_generation.csv"),
        "Iteration,ProofGenTime(ms)\n",
        "utf8",
      );
    }

    if (!fs.existsSync(path.join(DATA_DIR, "data_vote_cast.csv"))) {
      fs.writeFileSync(
        path.join(DATA_DIR, "data_vote_cast.csv"),
        "Iteration,Time(ms),Gas,GasUSD\n",
        "utf8",
      );
    }

    // ✅ NEW: online timing CSV (encrypt + proof + tx confirm)
    if (!fs.existsSync(path.join(DATA_DIR, "data_vote_online.csv"))) {
      fs.writeFileSync(
        path.join(DATA_DIR, "data_vote_online.csv"),
        "Iteration,OnlineTime(ms),EncryptTime(ms),ProofTime(ms),TxConfirmTime(ms),Gas,GasUSD\n",
        "utf8",
      );
    }

    if (!fs.existsSync(path.join(DATA_DIR, "data_average.csv"))) {
      fs.writeFileSync(
        path.join(DATA_DIR, "data_average.csv"),
        "AvgRegisterTime(ms),AvgRegisterGas,AvgTxConfirmTime(ms),AvgOnlineTime(ms),AvgVoteGas\n",
        "utf8",
      );
    }

    // ✅ NEW: offline tally timing (1 dòng cho toàn bộ)
    if (!fs.existsSync(path.join(DATA_DIR, "data_tally_offline.csv"))) {
      fs.writeFileSync(
        path.join(DATA_DIR, "data_tally_offline.csv"),
        "FetchTime(ms),DecryptTime(ms),CountTime(ms),TotalOffline(ms)\n",
        "utf8",
      );
    }
  });

  afterEach(function () {
    if (this.currentTest.state === "failed" && fs.existsSync(DATA_DIR)) {
      run.status = "FAILED";
      run.error = this.currentTest.err?.message ?? "Baseline execution failed";
      run.finishedAt = new Date().toISOString();
      saveRun();
    }
  });

  it("Test the full process", async () => {
    const signer = await createSigner1();
    const candidates = CANDIDATES;

    const { publicKey, privateKey } = generateRSAKeyPair();
    fs.writeFileSync(path.join(DATA_DIR, "public_key.pem"), publicKey);
    fs.writeFileSync(path.join(DATA_DIR, "private_key.pem"), privateKey);

    let totalRegisterTime = 0;
    let totalRegisterGas = 0;

    let totalTxConfirmTime = 0; // chỉ tx wait
    let totalOnlineTime = 0; // encrypt + proof + tx wait
    let totalVoteGas = 0;

    const commitments = [];
    for (let i = 0; i < REGISTERED_VOTERS; i++) {

      const t0 = performance.now();
      const commitment = await generateCommitment();
      commitments.push(commitment);

      let tx = await zktreevote
        .connect(signer)
        .registerVoter(i, commitment.commitment);

      let receipt = await tx.wait();
      const gasRegister = Number(receipt.gasUsed.toString());
      const gasRegisterUSD = convertGasToUsd(gasRegister);

      const t1 = performance.now();
      const registerTime = t1 - t0;

      totalRegisterTime += registerTime;
      totalRegisterGas += gasRegister;

      fs.appendFileSync(
        path.join(DATA_DIR, "data_voter_registration.csv"),
        `${i + 1},${registerTime},${gasRegister},${gasRegisterUSD}\n`,
        "utf8",
      );

    }
    const finalRoot = await zktreevote.roots(await zktreevote.currentRootIndex());
    run.contractAddress = zktreevote.address;
    run.registrationRoot = finalRoot;
    run.registrationCompletedAt = new Date().toISOString();
    saveRun();
    console.log(`Registered ${REGISTERED_VOTERS} credentials. Starting ${ITERATIONS} ballot workflows.`);

    const expectedCounts = {};
    for (let i = 0; i < ITERATIONS; i++) {
      const commitment = commitments[i];
      let tx;
      let receipt;

      const tOnlineStart = performance.now();

      const [ballot, choice] = getRandomBallot(candidates);
      expectedCounts[choice] = (expectedCounts[choice] || 0) + 1;

      const tEncStart = performance.now();
      const encryptedBallot = encryptMessage(publicKey, ballot);
      const tEncEnd = performance.now();
      const encryptTime = tEncEnd - tEncStart;

      const t2 = performance.now();
      const cd1 = await calculateMerkleRootAndZKProof(
        zktreevote.address,
        signer,
        TREE_LEVELS,
        commitment,
        "keys/Verifier.zkey",
      );
      const t3 = performance.now();
      const proofTime = t3 - t2;
      assert.equal(BigInt(cd1.root), BigInt(finalRoot), "Vote proof must use the final registration root");

      const t4 = performance.now();
      tx = await zktreevote
        .connect(signer)
        .vote(
          encryptedBallot,
          cd1.nullifierHash,
          cd1.root,
          cd1.proof_a,
          cd1.proof_b,
          cd1.proof_c,
        );

      receipt = await tx.wait();
      const gasVote = Number(receipt.gasUsed.toString());
      const gasVoteUSD = convertGasToUsd(gasVote);

      const t5 = performance.now();
      const txConfirmTime = t5 - t4;

      const onlineTime = t5 - tOnlineStart;

      totalTxConfirmTime += txConfirmTime;
      totalOnlineTime += onlineTime;
      totalVoteGas += gasVote;

      fs.appendFileSync(
        path.join(DATA_DIR, "data_proof_generation.csv"),
        `${i + 1},${proofTime}\n`,
        "utf8",
      );

      fs.appendFileSync(
        path.join(DATA_DIR, "data_vote_cast.csv"),
        `${i + 1},${txConfirmTime},${gasVote},${gasVoteUSD}\n`,
        "utf8",
      );

      fs.appendFileSync(
        path.join(DATA_DIR, "data_vote_online.csv"),
        `${
          i + 1
        },${onlineTime},${encryptTime},${proofTime},${txConfirmTime},${gasVote},${gasVoteUSD}\n`,
        "utf8",
      );

    }

    const avgRegisterTime = totalRegisterTime / REGISTERED_VOTERS;
    const avgRegisterGas = totalRegisterGas / REGISTERED_VOTERS;

    const avgTxConfirmTime = totalTxConfirmTime / ITERATIONS;
    const avgOnlineTime = totalOnlineTime / ITERATIONS;
    const avgVoteGas = totalVoteGas / ITERATIONS;

    console.log("===== AVERAGE METRICS =====");
    console.log(`Avg Register Time: ${avgRegisterTime.toFixed(2)} ms`);
    console.log(`Avg Register Gas: ${avgRegisterGas.toFixed(0)} units`);
    console.log(`Avg Tx Confirm Time: ${avgTxConfirmTime.toFixed(2)} ms`);
    console.log(
      `Avg Online Time (Encrypt+Proof+Tx): ${avgOnlineTime.toFixed(2)} ms`,
    );
    console.log(`Avg Vote Gas: ${avgVoteGas.toFixed(0)} units`);

    fs.appendFileSync(
      path.join(DATA_DIR, "data_average.csv"),
      `${avgRegisterTime},${avgRegisterGas},${avgTxConfirmTime},${avgOnlineTime},${avgVoteGas}\n`,
      "utf8",
    );

    const t6 = performance.now();
    const ballots = await zktreevote.getAllBallots();
    const t7 = performance.now();

    const decryptedBallots = decryptAllBallots(ballots, privateKey, candidates);
    const t8 = performance.now();

    const result = calcVoteCount(decryptedBallots);
    assert.equal(ballots.length, ITERATIONS, "Every accepted ballot must be stored");
    assert.equal(decryptedBallots.length, ITERATIONS, "Every stored ballot must decrypt");
    assert.deepEqual(result, expectedCounts, "Tally must match generated choices");
    const t9 = performance.now();

    const fetchTime = t7 - t6;
    const decryptTime = t8 - t7;
    const countTime = t9 - t8;
    const offlineTotal = t9 - t6;

    fs.appendFileSync(
      path.join(DATA_DIR, "data_tally_offline.csv"),
      `${fetchTime},${decryptTime},${countTime},${offlineTotal}\n`,
      "utf8",
    );

    run.status = "COMPLETED";
    run.finishedAt = new Date().toISOString();
    run.acceptedBallots = ballots.length;
    run.tally = result;
    saveRun();
    console.log("Tally result:", result);
    console.log(
      `Offline tally timing: fetch=${fetchTime}ms decrypt=${decryptTime}ms count=${countTime}ms total=${offlineTotal}ms`,
    );
  });
});
