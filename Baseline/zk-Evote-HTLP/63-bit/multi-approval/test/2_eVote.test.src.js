/* global describe it overwriteArtifact */
const { expect, assert } = require("chai");
const { ethers } = require("hardhat");
const poseidonGenContract = require("circomlibjs/src/poseidon_gencontract");
const fs = require("fs");
const path = require("path");
const { performance } = require("perf_hooks");

const RegisterCommitements = require("../src/IncMerkleTree");
const { MerkleTree: EligibilityMerkleTree } = require("../src/merkleTree");
const Voter = require("../src/voter");
const { mineToBlockNumber } = require("../src/utils");
const { vJsonCastVotePath, getVerificationKeys } = require("../src/snarkjsHelper");
const { RandomPuzzle } = require("../src/puzzle");

let eVoteInstance;
const n = 63;
const TREE_DEPTH = __DEPTH__;
const nVoters = __NVOTERS__;
const nCandidates = __nCandiadates__;
const nApproves = __nApproves__;
const k = __k__;
const t = 40;

// ===== BENCHMARK SETTINGS (SAFE TO EDIT) =====
const fee = 0;
const DEPOSIT = 0;
const DEPOSIT_ETH = ethers.utils.parseEther("0");

let voters;
let admin;
let relayer;

const _registrationBlockInterval = nVoters + 300;
const _votingBlockInterval = nVoters + 300;
const _tallyBlockInterval = nVoters + 300;

let registerCommitements;
let eligibilityMerkleTree;
let puzzle;

let U = 1n;
let V = 1n;
let tallyingResult = Array(nCandidates).fill(0);

const DATA_DIR = path.resolve(__dirname, "..", "data");

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}
function ensureCsv(filePath, header) {
  if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, header, "utf8");
}
function appendCsv(filePath, row) {
  fs.appendFileSync(filePath, row, "utf8");
}

assert(n <= 63, "n must be <= 63");
assert(
  Math.floor(Math.log2(nVoters)) + 1 <= k,
  "k must be >= 1 + floor(log2(nVoters))",
);

describe("zk-Evote-HTLP (benchmark version)", function () {
  this.timeout(0);

  before(async function () {
    this.timeout(0);

    ensureDir(DATA_DIR);
    ensureCsv(
      path.join(DATA_DIR, "data_voter_registration.csv"),
      "Iteration,TimeRegisterVoter(ms),Gas(Unit)\n",
    );
    ensureCsv(
      path.join(DATA_DIR, "data_proof_generation.csv"),
      "Iteration,ProofGenerationTime(ms)\n",
    );
    ensureCsv(
      path.join(DATA_DIR, "data_vote_cast.csv"),
      "Iteration,VoteCastTime(ms),Gas(Unit)\n",
    );

    ensureCsv(
      path.join(DATA_DIR, "data_vote_online.csv"),
      "Iteration,OnlineTotal(ms),ProofGen(ms),TxConfirm(ms),Gas(Unit)\n",
    );

    ensureCsv(
      path.join(DATA_DIR, "data_tally.csv"),
      "TimeSolvePuzzle(ms),TimeSetTallyTx(ms),OfflineTotal(ms),Gas(Unit)\n",
    );

    [admin, relayer] = await ethers.getSigners();

    voters = [];
    for (let i = 0; i < nVoters; i++) {
      voters.push(await new Voter(2 * DEPOSIT, n, nCandidates, nApproves, k));
    }

    for (let i = 0; i < nVoters; i++) {
      await ethers.provider.send("hardhat_setBalance", [
        voters[i].signer.address,
        "0x2386F26FC10000", // 0.001 ETH
      ]);
    }

    eligibilityMerkleTree = new EligibilityMerkleTree(voters.map((v) => v.address));
    for (let i = 0; i < nVoters; i++) {
      voters[i].setEligibilityProof(eligibilityMerkleTree);
    }

    registerCommitements = new RegisterCommitements(TREE_DEPTH);
    puzzle = new RandomPuzzle(n, t);

    assert(1n << BigInt(nCandidates * k) < puzzle.N, "2**(nCandidates * k) < N");

    await overwriteArtifact("PoseidonT3", poseidonGenContract.createCode(2));
    await overwriteArtifact("PoseidonT4", poseidonGenContract.createCode(3));
  });

  it("Deploy", async function () {
    const PoseidonT3 = await ethers.getContractFactory("PoseidonT3", admin);
    const poseidonT3 = await PoseidonT3.deploy();
    await poseidonT3.deployed();

    const PoseidonT4 = await ethers.getContractFactory("PoseidonT4", admin);
    const poseidonT4 = await PoseidonT4.deploy();
    await poseidonT4.deployed();

    const EVote = await ethers.getContractFactory("ZkEvoteHTLP", {
      libraries: {
        PoseidonT3: poseidonT3.address,
        PoseidonT4: poseidonT4.address,
      },
      signer: admin,
    });

    eVoteInstance = await EVote.deploy();
    await eVoteInstance.deployed();
  });

  it("Initialize", async function () {
    const solPuzzle = { N: puzzle.N, g: puzzle.g, h: puzzle.h, T: puzzle.T };
    const vKey = getVerificationKeys(vJsonCastVotePath);

    const tx = await eVoteInstance.initialize(
      eligibilityMerkleTree.getHexRoot(),
      _registrationBlockInterval,
      _votingBlockInterval,
      _tallyBlockInterval,
      TREE_DEPTH,
      nVoters,
      solPuzzle,
      vKey,
      k,
      { value: DEPOSIT_ETH },
    );
    await tx.wait();
  });

  it("Register", async function () {
    this.timeout(0);

    for (let i = 0; i < nVoters; i++) {
      const voter = voters[i];

      const t0 = performance.now();
      const tx = await eVoteInstance
        .connect(voter.signer)
        .register(voter.commitmentHash, voter.eligibilityProof, { value: DEPOSIT_ETH });
      const receipt = await tx.wait();
      const t1 = performance.now();

      appendCsv(
        path.join(DATA_DIR, "data_voter_registration.csv"),
        `${i + 1},${t1 - t0},${receipt.gasUsed.toString()}\n`,
      );

      registerCommitements.insertLeaves([voter.commitmentHash]);
    }
  });

  it("Cast Vote", async function () {
    this.timeout(0);

    const finishReg = await eVoteInstance.finishRegistartionBlockNumber();
    await mineToBlockNumber(finishReg.toNumber());

    for (let i = 0; i < nVoters; i++) {
      const voter = voters[i];

      // Start ballot timing
      const online0 = performance.now();

      const p0 = performance.now();
      await voter.genCastVoteData(registerCommitements, puzzle, relayer.address, fee);
      const p1 = performance.now();
      const proofGenMs = p1 - p0;

      appendCsv(
        path.join(DATA_DIR, "data_proof_generation.csv"),
        `${i + 1},${proofGenMs}\n`,
      );

      const t0 = performance.now();
      const tx = await eVoteInstance.connect(relayer).castVote(voter.castVoteData, fee, voter.zkProof);
      const receipt = await tx.wait();
      const t1 = performance.now();
      const txConfirmMs = t1 - t0;

      appendCsv(
        path.join(DATA_DIR, "data_vote_cast.csv"),
        `${i + 1},${txConfirmMs},${receipt.gasUsed.toString()}\n`,
      );

      // Stop ballot timing at receipt
      const online1 = performance.now();
      const onlineTotalMs = online1 - online0;

      appendCsv(
        path.join(DATA_DIR, "data_vote_online.csv"),
        `${i + 1},${onlineTotalMs},${proofGenMs},${txConfirmMs},${receipt.gasUsed.toString()}\n`,
      );

      U = (U * voter.castVoteData.u) % puzzle.N;
      V = (V * voter.castVoteData.v) % puzzle.N_square;
      tallyingResult = tallyingResult.map((x, j) => x + voter.d[j]);
    }
  });

  it("Set Tally", async function () {
    this.timeout(0);

    const finishVoting = await eVoteInstance.finishVotingBlockNumber();
    await mineToBlockNumber(finishVoting.toNumber());

    const s0 = performance.now();
    const { _w, halvingProof } = puzzle.solveSha256(U);
    const s1 = performance.now();
    const solveMs = s1 - s0;

    const tData = { D: tallyingResult, _w, vdfProof: halvingProof };

    const t0 = performance.now();
    const tx = await eVoteInstance.connect(admin).setTally(tData);
    const receipt = await tx.wait();
    const t1 = performance.now();
    const setTallyTxMs = t1 - t0;

    const offlineTotalMs = solveMs + setTallyTxMs;

    appendCsv(
      path.join(DATA_DIR, "data_tally.csv"),
      `${solveMs},${setTallyTxMs},${offlineTotalMs},${receipt.gasUsed.toString()}\n`,
    );

    console.log(`[TIME] solveSha256: ${solveMs.toFixed(2)} ms`);
    console.log(`[TIME] setTally tx: ${setTallyTxMs.toFixed(2)} ms`);
    console.log(`[TIME] offline total: ${offlineTotalMs.toFixed(2)} ms`);

    for (let i = 0; i < nCandidates; i++) {
      expect(await eVoteInstance.tallyingResult(i)).to.equal(tallyingResult[i]);
    }
  });
});