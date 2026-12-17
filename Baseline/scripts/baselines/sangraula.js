"use strict";

const path = require("node:path");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { receiptData } = require("./common");

exports.contract = "contracts/ZKTreeVote.sol:ZKTreeVote";
exports.depth = 20;
exports.batchSize = 1;
exports.inputs = [
  "hardhat.config.js",
  "package-lock.json",
  "test/utils.js",
  "keys/Verifier.zkey",
  "node_modules/zk-merkle-tree/dist/main.js",
];

exports.execute = async function ({ hre, native, root, run, options }) {
  const ethers = native("ethers");
  const { mimcSpongecontract } = native("circomlibjs");
  const { generateCommitment, calculateMerkleRootAndZKProof } =
    native("zk-merkle-tree");
  const {
    getRandomBallot,
    generateRSAKeyPair,
    encryptMessage,
    decryptAllBallots,
    calcVoteCount,
  } = native("./test/utils.js");
  const provider = new ethers.providers.JsonRpcProvider(options.rpcUrl);
  const signer = provider.getSigner(0);
  const factory = async (name) => {
    const a = await hre.artifacts.readArtifact(name);
    return new ethers.ContractFactory(a.abi, a.bytecode, signer);
  };
  const hasher = await new ethers.ContractFactory(
    mimcSpongecontract.abi,
    mimcSpongecontract.createCode("mimcsponge", 220),
    signer,
  ).deploy();
  await hasher.deployed();
  const verifier = await (await factory("Verifier")).deploy();
  await verifier.deployed();
  const vote = await (
    await factory("ZKTreeVote")
  ).deploy(20, hasher.address, verifier.address, 2);
  await vote.deployed();
  assert.equal(
    await vote.benchmarkMode(),
    false,
    "Proof verification must be enabled",
  );
  const credentials = [];
  for (let i = 0; i < options.registered; i++) {
    const c = await generateCommitment();
    credentials.push(c);
    await (await vote.registerVoter(i, c.commitment)).wait();
  }
  const finalRoot = await vote.roots(await vote.currentRootIndex());
  const { publicKey, privateKey } = generateRSAKeyPair();
  run.save({
    contractAddress: vote.address,
    registrationRoot: finalRoot,
    nativeParameters: {
      rsaBits: 2048,
      merkleDepth: 20,
      proofScope: "native membership and nullifier relation",
      encryptedBallotStoredOnChain: true,
    },
  });
  console.log(
    "SETUP DONE: registered=" +
      credentials.length +
      "; real proof verification enabled",
  );
  const expected = {};
  const total = options.ballots + 1;
  for (let i = 0; i < total; i++) {
    const start = performance.now();
    try {
      const [ballot, choice] = getRandomBallot(2);
      const encrypted = encryptMessage(publicKey, ballot);
      const cd = await calculateMerkleRootAndZKProof(
        vote.address,
        signer,
        20,
        credentials[i],
        path.join(root, "keys/Verifier.zkey"),
      );
      assert.equal(
        BigInt(cd.root),
        BigInt(finalRoot),
        "Proof must use the final registration root",
      );
      const prepared = performance.now();
      const receipt = await (
        await vote.vote(
          encrypted,
          cd.nullifierHash,
          cd.root,
          cd.proof_a,
          cd.proof_b,
          cd.proof_c,
        )
      ).wait();
      const end = performance.now(); // Stop before state assertions and output I/O.
      const raw = receiptData(receipt);
      const nullifierBytes = ethers.utils.hexZeroPad(
        ethers.BigNumber.from(cd.nullifierHash).toHexString(),
        32,
      );
      assert.equal(await vote.nullifiers(nullifierBytes), true);
      assert.equal(await vote.ballots(i), encrypted);
      expected[choice] = (expected[choice] || 0) + 1;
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
  const stored = await vote.getAllBallots();
  assert.equal(stored.length, total);
  const decrypted = decryptAllBallots(stored, privateKey, 2);
  assert.equal(decrypted.length, total);
  assert.deepEqual(calcVoteCount(decrypted), expected);
  return {
    registeredCredentials: credentials.length,
    acceptedRecords: stored.length,
    eachReceiptSucceeded: true,
    nullifiersConsumed: true,
    storedCiphertextsMatch: true,
    localDecryptionMatchesExpectedChoices: true,
    expectedCountsIncludingWarmup: expected,
  };
};
