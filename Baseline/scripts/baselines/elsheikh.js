"use strict";

const assert = require("node:assert/strict");
const { randomInt } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { receiptData } = require("./common");

exports.contract = "contracts/eVote.sol:ZkEvoteHTLP";
exports.depth = 10;
exports.batchSize = 1;
exports.inputs = [
  "hardhat.config.js",
  "package-lock.json",
  "src/voter.js",
  "src/utils.js",
  "src/IncMerkleTree.js",
  "src/merkleTree.js",
  "src/puzzle.js",
  "src/snarkjsHelper.js",
  "build/castVote_mainFinal.zkey",
  "build/castVote_main_js/castVote_main.wasm",
  "build/verifier_castVote_main.json",
];

exports.execute = async function ({ hre, native, run, options }) {
  const { ethers } = hre;
  const poseidon = native("circomlibjs/src/poseidon_gencontract");
  const Voter = native("./src/voter");
  const Commitments = native("./src/IncMerkleTree");
  const { MerkleTree } = native("./src/merkleTree");
  const { RandomPuzzle } = native("./src/puzzle");
  const { getRandomBigInt, mineToBlockNumber } = native("./src/utils");
  const { getVerificationKeys, vJsonCastVotePath } = native(
    "./src/snarkjsHelper",
  );
  const [admin, relayer] = await ethers.getSigners();
  const voters = [];
  for (let i = 0; i < options.registered; i++) {
    const v = await new Voter(0, 63, 2, 1, 10);
    await ethers.provider.send("hardhat_setBalance", [
      v.address,
      "0x2386F26FC10000",
    ]);
    voters.push(v);
  }
  const eligibility = new MerkleTree(voters.map((v) => v.address));
  for (const v of voters) v.setEligibilityProof(eligibility);
  const commitments = new Commitments(10);
  const puzzle = new RandomPuzzle(63, 40);
  assert(1n << 20n < puzzle.N);
  // Native dynamically generated Poseidon bytecode, without rewriting source artifacts.
  const libAddresses = {};
  for (const [name, arity] of [
    ["PoseidonT3", 2],
    ["PoseidonT4", 3],
  ]) {
    const artifact = await hre.artifacts.readArtifact(name);
    const lib = await new ethers.ContractFactory(
      artifact.abi,
      poseidon.createCode(arity),
      admin,
    ).deploy();
    await lib.deployed();
    libAddresses[name] = lib.address;
  }
  const vote = await (
    await ethers.getContractFactory("ZkEvoteHTLP", {
      signer: admin,
      libraries: libAddresses,
    })
  ).deploy();
  await vote.deployed();
  const interval = options.registered + 300;
  await (
    await vote.initialize(
      eligibility.getHexRoot(),
      interval,
      interval,
      interval,
      10,
      options.registered,
      { N: puzzle.N, g: puzzle.g, h: puzzle.h, T: puzzle.T },
      getVerificationKeys(vJsonCastVotePath),
      10,
      { value: 0 },
    )
  ).wait();
  for (const v of voters) {
    await (
      await vote
        .connect(v.signer)
        .register(v.commitmentHash, v.eligibilityProof, { value: 0 })
    ).wait();
    commitments.insertLeaves([v.commitmentHash]);
  }
  assert.equal((await vote.registeredCount()).toNumber(), options.registered);
  await mineToBlockNumber(
    (await vote.finishRegistartionBlockNumber()).toNumber(),
  );
  run.save({
    contractAddress: vote.address,
    registrationRoot: String(commitments.getRoot?.() ?? (await vote.getRoot())),
    nativeParameters: {
      modulusBits: 63,
      prototypeOnly: true,
      puzzleT: 40,
      packingBitsPerCandidate: 10,
      merkleDepth: 10,
      relayerFee: 0,
      registrationDepositWei: "0",
    },
    limitation:
      "63-bit native prototype. Not a cryptographically equivalent 1024-bit implementation.",
  });
  console.log(
    "SETUP DONE: registered=" + voters.length + "; ElSheikh 63-bit prototype",
  );
  let U = 1n,
    V = 1n;
  for (let i = 0; i < options.ballots + 1; i++) {
    const v = voters[i];
    const start = performance.now();
    try {
      // Credentials are pre-registered. Resample the actual voting choice and encryption
      // randomness here, so voter-side ballot work is inside the OAL window.
      const choice = randomInt(2);
      v.d = choice ? [0, 1] : [1, 0];
      v.aggregated_d = BigInt(v.d[0]) + (BigInt(v.d[1]) << 10n);
      v.r = getRandomBigInt(126);
      await v.genCastVoteData(commitments, puzzle, relayer.address, 0);
      const prepared = performance.now();
      const receipt = await (
        await vote.connect(relayer).castVote(v.castVoteData, 0, v.zkProof)
      ).wait();
      const end = performance.now();
      const raw = receiptData(receipt);
      U = (U * v.castVoteData.u) % puzzle.N;
      V = (V * v.castVoteData.v) % puzzle.N_square;
      assert.equal(
        await vote.nullifierHashes(v.castVoteData.nullifierHash),
        true,
      );
      assert.equal((await vote.U()).toString(), U.toString());
      assert.equal((await vote.V()).toString(), V.toString());
      run.add({
        attempt: i + 1,
        isWarmup: i === 0,
        batchId: i + 1,
        batchSize: 1,
        status: "ACCEPTED",
        ...raw,
        bvcGas: raw.txGasUsed,
        oalMs: end - start,
        prepareMs: prepared - start,
        batchAssemblyMs: 0,
        batchProcessingMs: 0,
        submitToReceiptMs: end - prepared,
      });
      if (i && i % 20 === 0)
        console.log("PROGRESS: measured=" + i + "/" + options.ballots);
    } catch (e) {
      run.add({
        attempt: i + 1,
        isWarmup: i === 0,
        batchId: i + 1,
        batchSize: 1,
        status: "FAILED",
        error: e.message,
      });
      throw e;
    }
  }
  return {
    registeredCredentials: voters.length,
    acceptedBallots: options.ballots + 1,
    eachReceiptSucceeded: true,
    nullifiersConsumed: true,
    cumulativeCiphertextStateMatches: true,
    finalU: U.toString(),
    finalV: V.toString(),
    tallyNotMeasured: true,
  };
};
