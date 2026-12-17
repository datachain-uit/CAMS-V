"use strict";

// Reuse native crypto modules, the fixed 10-ballot circuit and its real keys.
// This adapter changes orchestration and measurement only.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { randomInt } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { performance } = require("node:perf_hooks");
const { csv, receiptData } = require("./common");

exports.contract = "contracts/VoteContainer.sol:VoteContainer";
exports.depth = 10;
exports.batchSize = 10;
exports.inputs = [
  "hardhat.config.js",
  "package-lock.json",
  "javascript/BabyJubPoint.js",
  "javascript/SchnorrSignature.js",
  "javascript/ProofOfVoteValidity.js",
  "javascript/merkle.js",
  "circuit/voteBatch/out",
  "circuit/voteBatch/proving.key",
  "circuit/voteBatch/verification.key",
  "circuit/voteBatch/abi.json",
];

exports.execute = async function ({ hre, native, root, run, options }) {
  const { ethers } = hre;
  const { keyGenRand, BabyJubPoint, Fr } = native(
    "./javascript/BabyJubPoint.js",
  );
  const { ProofOfVoteValidity, verifyVoteValidity } = native(
    "./javascript/ProofOfVoteValidity.js",
  );
  const Schnorr = native("./javascript/SchnorrSignature.js");
  const Merkle = native("./javascript/merkle.js");
  const mimc = native("circomlib/src/mimc7.js");
  const ffutils = native("ffjavascript").utils;
  const artifactDir = path.join(root, "circuit/voteBatch");
  const abi = JSON.parse(fs.readFileSync(path.join(artifactDir, "abi.json")));
  assert.equal(
    abi.inputs.find((i) => i.name === "voterID").components.size,
    10,
    "Requires the existing 10-ballot circuit",
  );
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "camsv-emami-"));
  fs.copyFileSync(path.join(artifactDir, "abi.json"), path.join(work, "abi.json"));
  const point = (p) => [p.x.toString(), p.y.toString()];
  const makeTree = (leaves) => {
    const t = new Merkle();
    t.addLeaves(leaves, true);
    t.makeTree();
    return t;
  };
  const retryRead = async (fn) => {
    for (let i = 0; ; i++) {
      try { return await fn(); } catch (e) {
        if (i >= 5 || !/socket|other side closed|fetch failed|ECONNRESET|EPIPE|ETIMEDOUT/i.test(String(e.message))) throw e;
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
  };
  const readPoint = async (vote, name) => [
    await vote[name](0),
    await vote[name](1),
  ];
  const zok = (args, input) => {
    // Read-only circuit/key mounts. Witness and proof never overwrite native files.
    const r = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        ...(input == null ? [] : ["-i"]),
        "--entrypoint",
        "zokrates",
        "-v",
        artifactDir + ":/artifacts:ro",
        "-v",
        work + ":/work",
        "-w",
        "/work",
        "zokrates/zokrates:0.7.6",
        ...args,
      ],
      {
        input: input == null ? undefined : input + "\n",
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    if (r.error) throw r.error;
    if (r.status !== 0)
      throw new Error("ZoKrates " + args[0] + " failed: exit=" + r.status);
  };
  try {
    const [admin, dec1, dec2, bb] = await ethers.getSigners();
    const voters = Array.from({ length: options.registered }, () =>
      keyGenRand(),
    );
    const leaves = Array(1024).fill(0n);
    voters.forEach((v, i) => {
      leaves[i] = { x: v.Public_point.x, y: v.Public_point.y };
    });
    let tree = makeTree(leaves);
    let expectedRoot = tree.getMerkleRoot().toString();
    const initialRoot = expectedRoot;
    const vote = await (
      await ethers.getContractFactory("VoteContainer", admin)
    ).deploy();
    await vote.waitForDeployment();
    await (await vote.addMerkleRoot(BigInt(expectedRoot))).wait();
    let H = new BabyJubPoint(0n, 1n);
    for (const signer of [dec1, dec2]) {
      const key = keyGenRand();
      H = H.add(key.Public_point);
      await (
        await vote.addDecryptorPublicKey(signer.address, BigInt(key.Public_key))
      ).wait();
    }
    await (await vote.addEligibleBulletinBoards(bb.address)).wait();
    const compressedKey = await vote.endRegistration.staticCall();
    await (await vote.endRegistration()).wait();
    const [hx, hy] = new BabyJubPoint().decompress(
      ffutils.leInt2Buff(BigInt(compressedKey), 32),
    );
    assert.deepEqual(point(H), [hx.toString(), hy.toString()]);
    run.save({
      contractAddress: await vote.getAddress(),
      registrationRoot: initialRoot,
      nativeParameters: {
        merkleDepth: 10,
        batchSize: 10,
        bulletinBoards: 1,
        decryptors: 2,
        zokratesImage: "zokrates/zokrates:0.7.6",
        voterPreparation: "sequential within each full batch",
        schnorrSignaturesRequired: true,
        circuitArtifactsReused: true,
      },
    });
    console.log(
      "SETUP DONE: registered=" +
        voters.length +
        "; batch size=10; artifacts reused",
    );
    const batchColumns = [
      "batchId",
      "isWarmup",
      "acceptedBallots",
      "gasUsed",
      "bvcGas",
      "firstBallotToReceiptMs",
      "bbProcessMs",
      "witnessMs",
      "proofMs",
      "submitToReceiptMs",
      "txHash",
      "blockNumber",
      "prevRoot",
      "nextRoot",
    ];
    fs.writeFileSync(path.join(run.dir, "batches.csv"), csv(batchColumns));
    let R = new BabyJubPoint(0n, 1n),
      C = new BabyJubPoint(0n, 1n);
    let yesCount = 0;
    const total = options.ballots + 10;
    for (let offset = 0; offset < total; offset += 10) {
      const batchId = offset / 10 + 1,
        isWarmup = offset === 0;
      const batch = [];
      let receipt;
      try {
        // Finish this ready batch before generating the next. There is no injected
        // arrival delay or queue of all 1,000 ballots prepared at the start.
        for (let k = 0; k < 10; k++) {
          const start = performance.now();
          const index = offset + k,
            v = voters[index],
            choice = randomInt(2);
          const prover = new ProofOfVoteValidity(H);
          let encryptedVote, commitment, challenge, proof;
          for (let tries = 0; tries < 50; tries++) {
            ({ encryptedVote, commitment } = prover.voteCommit(choice));
            challenge = mimc.multiHash(
              [
                ...point(encryptedVote.X),
                ...point(encryptedVote.Y),
                ...point(commitment.A1),
                ...point(commitment.B1),
                ...point(commitment.A2),
                ...point(commitment.B2),
              ].map(BigInt),
            );
            proof = prover.generateProof(challenge);
            const value = (x) => (x instanceof Fr ? x.n : BigInt(x));
            if (value(proof.d1) >= 0n && value(proof.d2) >= 0n) break;
            if (tries === 49)
              throw new Error("Native scalar generation exceeded 50 attempts");
          }
          assert(
            verifyVoteValidity(H, encryptedVote, commitment, challenge, proof),
          );
          const sig = Schnorr.sign(
            BigInt(v.Secret_in_field),
            [...point(encryptedVote.X), ...point(encryptedVote.Y)].map(BigInt),
          );
          assert(
            sig && sig.E != null && sig.S != null,
            "Native Schnorr signing failed",
          );
          const prepared = performance.now();
          batch.push({
            index,
            choice,
            v,
            encryptedVote,
            commitment,
            challenge,
            proof,
            sig,
            start,
            prepared,
          });
        }
        const ready = performance.now();
        const prevRoot = expectedRoot,
          prevR = R,
          prevC = C;
        assert.equal((await retryRead(() => vote.merkleRoot())).toString(), prevRoot);
        assert.deepEqual((await retryRead(() => readPoint(vote, "R"))).map(String), point(R));
        assert.deepEqual((await retryRead(() => readPoint(vote, "C"))).map(String), point(C));
        const paths = [];
        for (const item of batch) {
          const {
            index,
            v,
            encryptedVote: enc,
            commitment,
            challenge,
            proof,
            sig,
          } = item;
          assert.notEqual(leaves[index], 0n, "Credential already consumed");
          assert(verifyVoteValidity(H, enc, commitment, challenge, proof));
          assert(
            Schnorr.verify(
              BigInt(sig.E),
              BigInt(sig.S),
              BigInt(v.Public_key),
              [...point(enc.X), ...point(enc.Y)].map(BigInt),
            ),
            "Native Schnorr verification failed",
          );
          tree = makeTree(leaves);
          const siblings = tree
            .getProof(index)
            .map((node) => String(node.left ?? node.right));
          assert.equal(siblings.length, 10);
          paths.push(siblings);
          R = R.add(enc.X);
          C = C.add(enc.Y);
          leaves[index] = 0n;
        }
        tree = makeTree(leaves);
        expectedRoot = tree.getMerkleRoot().toString();
        const val = (x) => String(x instanceof Fr ? x.n : x);
        const input = [
          prevRoot,
          point(prevR),
          point(prevC),
          expectedRoot,
          point(R),
          point(C),
          point(H),
          batch.map((b) => String(b.index)),
          batch.map((b) => point(b.v.Public_point)),
          paths,
          batch.map((b) => point(b.encryptedVote.X)),
          batch.map((b) => point(b.encryptedVote.Y)),
          batch.map((b) => val(b.sig.S)),
          batch.map((b) => val(b.sig.E)),
          ...["A1", "A2", "B1", "B2"].map((key) =>
            batch.map((b) => point(b.commitment[key])),
          ),
          ...["d1", "d2", "r1", "r2"].map((key) =>
            batch.map((b) => val(b.proof[key])),
          ),
        ];
        const witnessStart = performance.now();
        fs.rmSync(path.join(work, "proof.json"), { force: true });
        zok(
          ["compute-witness", "-i", "/artifacts/out", "--abi", "--stdin"],
          JSON.stringify(input),
        );
        const witnessEnd = performance.now();
        zok([
          "generate-proof",
          "-i",
          "/artifacts/out",
          "-p",
          "/artifacts/proving.key",
        ]);
        const proofEnd = performance.now();
        const output = JSON.parse(
          fs.readFileSync(path.join(work, "proof.json")),
        );
        const expectedInputs = [
          prevRoot,
          ...point(prevR),
          ...point(prevC),
          expectedRoot,
          ...point(R),
          ...point(C),
          ...point(H),
          "1",
        ];
        assert.deepEqual(
          output.inputs.map((x) => BigInt(x).toString()),
          expectedInputs,
        );
        const p = output.proof;
        const freshProvider = new ethers.JsonRpcProvider(options.rpcUrl);
        const freshSigner = await freshProvider.getSigner(3);
        const freshVote = new ethers.Contract(await vote.getAddress(), vote.interface, freshSigner);
        const submit = performance.now();
        receipt = await (
          await freshVote
            .castVote(
              p.a,
              p.b,
              p.c,
              prevRoot,
              point(prevR),
              point(prevC),
              expectedRoot,
              point(R),
              point(C),
              { gasLimit: Number(process.env.CAMS_BASELINE_GAS_LIMIT || 8_000_000) },
            )
        ).wait();
        const end = performance.now();
        const raw = receiptData(receipt);
        assert.equal((await retryRead(() => vote.merkleRoot())).toString(), expectedRoot);
        assert.deepEqual((await retryRead(() => readPoint(vote, "R"))).map(String), point(R));
        assert.deepEqual((await retryRead(() => readPoint(vote, "C"))).map(String), point(C));
        for (const b of batch) {
          yesCount += b.choice;
          run.add({
            attempt: b.index + 1,
            isWarmup,
            batchId,
            batchSize: 10,
            status: "ACCEPTED",
            ...raw,
            bvcGas: raw.txGasUsed / 10,
            oalMs: end - b.start,
            prepareMs: b.prepared - b.start,
            batchAssemblyMs: ready - b.prepared,
            batchProcessingMs: submit - ready,
            submitToReceiptMs: end - submit,
          });
        }
        const batchRow = {
          batchId,
          isWarmup,
          acceptedBallots: 10,
          gasUsed: raw.txGasUsed,
          bvcGas: raw.txGasUsed / 10,
          firstBallotToReceiptMs: end - batch[0].start,
          bbProcessMs: witnessStart - ready,
          witnessMs: witnessEnd - witnessStart,
          proofMs: proofEnd - witnessEnd,
          submitToReceiptMs: end - submit,
          txHash: raw.txHash,
          blockNumber: raw.blockNumber,
          prevRoot,
          nextRoot: expectedRoot,
        };
        fs.appendFileSync(
          path.join(run.dir, "batches.csv"),
          csv(batchColumns.map((k) => batchRow[k])),
        );
        console.log(
          "PROGRESS: " +
            (isWarmup
              ? "warm-up batch accepted"
              : "measured=" + offset + "/" + options.ballots),
        );
      } catch (e) {
        run.add({
          attempt: offset + 1,
          isWarmup,
          batchId,
          batchSize: 10,
          status: "FAILED",
          error: e.message,
          txHash: receipt?.hash,
          txGasUsed: receipt?.gasUsed?.toString(),
        });
        throw e;
      }
    }
    assert.equal(
      leaves.filter((x) => x !== 0n).length,
      options.registered - total,
    );
    return {
      registeredCredentials: voters.length,
      acceptedBallots: total,
      acceptedBatches: total / 10,
      eachReceiptSucceeded: true,
      eachBatchRootAndCiphertextStateMatches: true,
      consumedCredentialLeaves: total,
      finalRoot: expectedRoot,
      expectedYesIncludingWarmup: yesCount,
      tallyNotMeasured: true,
    };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};
