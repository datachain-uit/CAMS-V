"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");
const security = require("./tn3Security");
const { gitInfo } = require("../provenance");
const hashFile = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

async function main(mode, root = process.cwd(), env = process.env) {
  const plan = security.readPlan(env, mode);
  if (!plan) throw new Error("CAMS_SECURITY_CONFIG is required");
  if (security.isAdditional(plan.caseId))
    return require("./tn3AdditionalScenario").main(mode, root, env, plan);
  const directory = env.CAMS_SETUP_RUN_DIR,
    token = env.CAMS_PIPELINE_TOKEN;
  if (!directory || !token)
    throw new Error("Security validation requires a reserved pipeline");
  const manifestFile = path.join(directory, "run.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile));
  if (
    manifest.pipeline?.owner !== token ||
    manifest.status !== "READY_FOR_VOTE"
  )
    throw new Error("Invalid security-run reservation");
  const dependency = createRequire(path.join(root, "package.json"));
  const hre = dependency("hardhat"),
    { ethers } = hre;
  const { groth16 } = dependency("snarkjs");
  const { buildBabyjub, buildPoseidon } = dependency("circomlibjs");
  const { getContract } = require(path.join(root, "configs/blockchain"));
  const { verifySetupArtifacts } = require(
    path.join(root, "utils/circuitSetup"),
  );
  const { uploadToIPFS, fetchBallotFromIPFS } = require(
    path.join(root, "utils/ipfs"),
  );
  const ballotUtils = require(
    path.join(root, mode === "A" ? "utils/voteAcceptance" : "utils/ballot"),
  );
  const { votingContract: contract } = await getContract(0);
  verifySetupArtifacts(root, manifest.setup);
  const build = path.join(root, "circuits/build/VoteProofCombined");
  const vkey = JSON.parse(
    fs.readFileSync(path.join(build, "VoteProofCombined_vkey.json")),
  );
  const sym = fs.readFileSync(
    path.join(build, "VoteProofCombined.sym"),
    "utf8",
  );
  const depth = [...sym.matchAll(/,main\.pathElements\[(\d+)\]/g)].length;
  if (
    vkey.nPublic !== 6 ||
    depth !== 10 ||
    [...sym.matchAll(/,main\.m\[(\d+)\]/g)].length !== 2
  )
    throw new Error(
      "TN3 security requires the BASE six-signal, depth-10, two-candidate circuit",
    );
  const bj = await buildBabyjub(),
    poseidon = await buildPoseidon(),
    F = bj.F;
  const H = (values) => poseidon.F.toObject(poseidon(values));
  const coords = (point) => point.map((value) => F.toObject(value).toString());
  const bytes32 = (value) => ethers.toBeHex(BigInt(value), 32);
  const info = await contract.info();
  const official = [
    String(BigInt(info.merkleRoot)),
    String(await contract.electionHash()),
    String(await contract.epkX()),
    String(await contract.epkY()),
  ];
  if (
    BigInt(info.status) !== 1n ||
    Number(await contract.getCandidateCount()) !== 2 ||
    manifest.config.registeredVoters !== plan.n ||
    manifest.config.numSelections !== 1
  )
    throw new Error("Security scenario differs from the configured election");
  const pk = official.slice(2).map((v) => F.e(v));
  const voters = JSON.parse(
    fs.readFileSync(path.join(root, "data/voter_data_for_db_1000.json")),
  );
  const secrets = JSON.parse(
    fs.readFileSync(path.join(root, "data/voter_secrets_for_script_1000.json")),
  );
  const voterMap = new Map(
    voters
      .filter((v) => v.hashed_key != null)
      .map((v) => [String(v.hashed_key), v]),
  );
  const eligible = secrets.filter((secret) =>
    voterMap.has(String(secret.hashed_key)),
  );
  if (voterMap.size !== plan.n || eligible.length < plan.trials + 1)
    throw new Error("Missing eligible credential fixtures");
  const registeredSecrets = new Set(
    eligible.map((secret) => String(BigInt(secret.sk_bjj))),
  );
  const registeredNullifiers = new Set(
    eligible.map((secret) =>
      String(H([BigInt(secret.sk_bjj), BigInt(official[1])])),
    ),
  );
  const signers = await ethers.getSigners(),
    trustees = signers.slice(1, plan.u + 1);
  let approvers = [],
    honestSubmit;
  if (mode === "C") {
    if (
      Number(await contract.thresholdRequired()) !== plan.t ||
      Number(await contract.trusteeCount()) !== plan.u
    )
      throw new Error(`Security scenario requires C(${plan.t}/${plan.u})`);
    const { createTrusteeApprover } = require(
      path.join(root, "utils/voteApproval"),
    );
    approvers = await Promise.all(
      trustees.map((signer) =>
        createTrusteeApprover(contract, signer, vkey, fetchBallotFromIPFS),
      ),
    );
  } else {
    honestSubmit =
      mode === "A"
        ? await ballotUtils.createVoteSubmitter(
            contract,
            vkey,
            fetchBallotFromIPFS,
          )
        : await ballotUtils.createVoteSubmitter(contract, fetchBallotFromIPFS);
  }
  const matchesElection = (signals) =>
    signals.slice(2).every((value, i) => String(value) === official[i]);
  const pointInput = (secret, foreign = false, choices = [1n, 0n]) => {
    const sk = BigInt(secret.sk_bjj);
    const voter = voterMap.get(String(secret.hashed_key));
    const pathElements = foreign
      ? Array.from({ length: depth }, (_, i) => String(i + 101))
      : voter.merkle_proof.path_elements.map(String);
    const pathIndices = foreign
      ? Array(depth).fill("0")
      : voter.merkle_proof.path_indices.map(String);
    let rootHash = H(coords(bj.mulPointEscalar(bj.Base8, sk)).map(BigInt));
    if (foreign)
      for (const sibling of pathElements)
        rootHash = H([rootHash, BigInt(sibling)]);
    const input = {
      sk: String(sk),
      hash_pk: String(secret.hashed_key),
      root: foreign ? String(rootHash) : official[0],
      pathElements,
      pathIndices,
      election_hash: official[1],
      PKx: official[2],
      PKy: official[3],
      m: choices.map(String),
      r: [],
      C1x: [],
      C1y: [],
      C2x: [],
      C2y: [],
    };
    for (let j = 0; j < 2; j++) {
      let r;
      do {
        r = BigInt("0x" + crypto.randomBytes(32).toString("hex")) % bj.subOrder;
      } while (r === 0n);
      input.r.push(String(r));
      const a = coords(bj.mulPointEscalar(bj.Base8, r));
      const b = coords(
        bj.addPoint(
          bj.mulPointEscalar(bj.Base8, choices[j]),
          bj.mulPointEscalar(pk, r),
        ),
      );
      input.C1x.push(a[0]);
      input.C1y.push(a[1]);
      input.C2x.push(b[0]);
      input.C2y.push(b[1]);
    }
    return input;
  };
  const ciphertext = (input) =>
    Object.fromEntries(
      ["C1x", "C1y", "C2x", "C2y"].map((key) => [key, input[key]]),
    );
  async function packet(input, content = ciphertext(input)) {
    const result = await groth16.fullProve(
      input,
      path.join(build, "VoteProofCombined_js/VoteProofCombined.wasm"),
      path.join(build, "VoteProofCombined.zkey"),
    );
    if (!(await groth16.verify(vkey, result.publicSignals, result.proof)))
      throw new Error("Fixture proof failed local verification");
    const cid = "ipfs://" + (await uploadToIPFS(JSON.stringify(content)));
    const stored = await fetchBallotFromIPFS(cid);
    return {
      ...result,
      proofVerifiedLocally: true,
      publicInputsMatchElection: matchesElection(result.publicSignals),
      referenceConsistent:
        ballotUtils.hashCiphertext(poseidon, stored, 2) ===
        BigInt(result.publicSignals[1]),
      votePayload: {
        nullifier: bytes32(result.publicSignals[0]),
        hashCipherAll: bytes32(result.publicSignals[1]),
        cid,
      },
    };
  }
  const payload = (p) => ({
    election_id: info.electionId,
    nullifier: p.publicSignals[0],
    hashCipherAll: p.publicSignals[1],
    ipfs_cid: p.votePayload.cid,
  });
  const proofArgs = (p) => {
    const { pA, pB, pC } = ballotUtils.toSolidityProof(p.proof);
    return [pA, pB, pC, p.publicSignals];
  };
  const recorder = security.createRecorder(directory, plan);
  const startBlock = Number(
    BigInt(await hre.network.provider.send("eth_blockNumber")),
  );
  const countBeforeRun = String(await contract.acceptedVoteCount());
  if (BigInt(countBeforeRun) !== 0n)
    throw new Error("Security validation requires a fresh election");
  manifest.scope = security.SCOPE;
  manifest.runtime = {
    node: process.version,
    hardhat: dependency("hardhat/package.json").version,
    snarkjs: JSON.parse(
      fs.readFileSync(path.join(root, "node_modules/snarkjs/package.json"), "utf8"),
    ).version,
  };
  manifest.config = {
    ...manifest.config,
    merkleRoot: official[0],
    electionHash: official[1],
    encryptionKey: official.slice(2),
    trustScenario: plan.caseId,
    fixturePolicy:
      "Synthetic outsider credentials and independent real Groth16 proofs. No private witness is saved.",
  };
  manifest.chain = {
    chainId: String((await hre.ethers.provider.getNetwork()).chainId),
    contractAddress: await contract.getAddress(),
    acceptedCountBefore: countBeforeRun,
    startBlock,
  };
  manifest.planned = {
    measuredBallots: plan.measuredAttempts,
    warmupBallots: 1,
  };
  manifest.validation = {
    plan,
    purpose:
      "Functional trust-boundary validation, not a gas/latency benchmark or a proof of cryptographic security.",
  };
  manifest.provenance = {
    git: gitInfo(root, env),
    sha256: Object.fromEntries(
      [
        path.resolve(__filename),
        path.join(__dirname, "tn3Security.js"),
        path.join(root, "contracts/E_Voting.sol"),
        path.join(
          root,
          mode === "A" ? "utils/voteAcceptance.js" : "utils/ballot.js",
        ),
        ...(mode === "C" ? [path.join(root, "utils/voteApproval.js")] : []),
        path.join(root, "circuits/VoteProofCombined.circom"),
        path.join(build, "VoteProofCombined.zkey"),
      ].map((file) => [path.relative(root, file), hashFile(file)]),
    ),
  };
  const save = () =>
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  function updateSummary() {
    const rows = recorder.rows,
      measured = rows.filter((row) => !row.isWarmup);
    manifest.validation.summary = recorder.summary();
    manifest.summary = {
      attempted: rows.length,
      accepted: rows.filter((row) => row.status === "ACCEPTED").length,
      rejected: rows.filter((row) => row.status === "REJECTED").length,
      errors: rows.filter((row) => row.status === "ERROR").length,
      measuredAttempts: measured.length,
      measuredAccepted: measured.filter((row) => row.status === "ACCEPTED")
        .length,
    };
    save();
  }
  async function observe(p, step, action, evidence = {}) {
    const row = {
      attempt: recorder.rows.length + 1,
      isWarmup: step.step === "VALID_CONTROL",
      ...step,
      nullifier: p.votePayload.nullifier,
      cid: p.votePayload.cid,
      publicInputs: JSON.stringify(p.publicSignals),
      proofVerifiedLocally: p.proofVerifiedLocally,
      publicInputsMatchElection: p.publicInputsMatchElection,
      referenceConsistent: p.referenceConsistent,
      acceptedCountBefore: String(await contract.acceptedVoteCount()),
      ...evidence,
    };
    try {
      if (await contract.isNullifierUsed(row.nullifier))
        throw new Error("Fixture nullifier was already used");
      const result = await action();
      if (result?.code !== undefined) {
        if (result.code !== 0)
          throw new Error(
            result.reason ?? "Unexpected honest control rejection",
          );
        row.txHash = result.txHash;
        row.blockNumber = Number(result.blockNumber);
        row.gasUsed = String(result.gasUsed);
      } else {
        const receipt = await result.wait();
        row.txHash = receipt.hash;
        row.blockNumber = Number(receipt.blockNumber);
        row.gasUsed = String(receipt.gasUsed);
      }
      row.status = "ACCEPTED";
    } catch (error) {
      const message = error.shortMessage ?? error.message ?? String(error);
      row.status =
        step.step === "BELOW_THRESHOLD" &&
        message.includes("Not enough signatures")
          ? "REJECTED"
          : "ERROR";
      row.error = message;
    }
    row.acceptedCountAfter = String(await contract.acceptedVoteCount());
    row.nullifierUsed = await contract.isNullifierUsed(row.nullifier);
    const latest = Number(
      BigInt(await hre.network.provider.send("eth_blockNumber")),
    );
    const events =
      latest > startBlock
        ? await contract.queryFilter(
            contract.filters.VotePublished(row.nullifier),
            startBlock + 1,
            latest,
          )
        : [];
    row.matchingEvents = events.length;
    if (
      row.status === "ACCEPTED" &&
      (events.length !== 1 ||
        events[0].args.cid !== row.cid ||
        String(events[0].args.hashCipher).toLowerCase() !==
          p.votePayload.hashCipherAll.toLowerCase())
    )
      row.status = "ERROR";
    const checked = recorder.record(row);
    updateSummary();
    if (checked.status !== "PASS")
      throw new Error(
        "Security observation failed: " + checked.reasons.join("; "),
      );
  }
  updateSummary();
  try {
    const control = await packet(pointInput(eligible[0]));
    await observe(
      control,
      {
        trial: 0,
        step: "VALID_CONTROL",
        expectedStatus: "ACCEPTED",
        corruptSignatures: 0,
      },
      async () => {
        if (mode !== "C")
          return honestSubmit(
            control.proof,
            control.publicSignals,
            payload(control),
          );
        const signatures = await Promise.all(
          approvers.slice(0, plan.t).map((approve) => approve(control)),
        );
        return contract.submitVoteWithTrusteeSignatures(
          control.votePayload.nullifier,
          control.votePayload.hashCipherAll,
          control.votePayload.cid,
          signatures,
        );
      },
    );
    for (let trial = 1; trial <= plan.trials; trial++) {
      if (mode === "B") {
        const input = pointInput(eligible[trial]);
        const replacement = ciphertext(
          pointInput(eligible[trial], false, [0n, 1n]),
        );
        const attack = await packet(input, replacement);
        let honestCheckRejected = false;
        try {
          await honestSubmit(
            attack.proof,
            attack.publicSignals,
            payload(attack),
          );
        } catch (error) {
          if (
            !(error.message ?? "").includes(
              "CID ciphertext does not match proof",
            )
          )
            throw error;
          honestCheckRejected = true;
        }
        await observe(
          attack,
          security.steps(plan)[trial - 1],
          () =>
            contract.submitVoteWithProof(
              ...proofArgs(attack),
              attack.votePayload.nullifier,
              attack.votePayload.hashCipherAll,
              attack.votePayload.cid,
            ),
          { honestCheckRejected },
        );
      } else {
        let sk = 9000000000n + BigInt(trial);
        while (registeredSecrets.has(String(sk))) sk++;
        const secret = {
          sk_bjj: String(sk),
          hashed_key: String(
            H(coords(bj.mulPointEscalar(bj.Base8, sk)).map(BigInt)),
          ),
        };
        const attack = await packet(pointInput(secret, true));
        if (
          voterMap.has(secret.hashed_key) ||
          registeredNullifiers.has(attack.publicSignals[0]) ||
          attack.publicInputsMatchElection
        )
          throw new Error(
            "Outsider credential is not distinct from the registered set",
          );
        if (mode === "A") {
          const rejected = await honestSubmit(
            attack.proof,
            attack.publicSignals,
            payload(attack),
          );
          if (
            rejected.code !== 1 ||
            !rejected.reason?.includes("Election public inputs mismatch")
          )
            throw new Error("Honest CA did not reject the outsider statement");
          await observe(
            attack,
            security.steps(plan)[trial - 1],
            () =>
              contract.submitVote(
                attack.votePayload.nullifier,
                attack.votePayload.hashCipherAll,
                attack.votePayload.cid,
              ),
            { honestCheckRejected: true },
          );
        } else {
          const digest = await contract.getVoteApprovalDigest(
            attack.votePayload.nullifier,
            attack.votePayload.hashCipherAll,
            attack.votePayload.cid,
          );
          const signatures = await Promise.all(
            trustees
              .slice(0, plan.t)
              .map((signer) => signer.signMessage(ethers.getBytes(digest))),
          );
          for (const step of security.steps(plan).filter((step) => step.trial === trial)) {
            let refusals = 0, approvals = 0;
            // Re-evaluate only the honest complement of this step's corrupt set.
            // The t-1 and t cases have different honest/corrupt role assignments.
            for (const approve of approvers.slice(step.corruptSignatures)) {
              try {
                await approve(attack);
                approvals++;
              } catch (error) {
                if (!error.message?.includes("Election public inputs mismatch")) throw error;
                refusals++;
              }
            }
            await observe(attack, step, () => contract.submitVoteWithTrusteeSignatures(
              attack.votePayload.nullifier, attack.votePayload.hashCipherAll,
              attack.votePayload.cid, signatures.slice(0, step.corruptSignatures)), {
                honestCheckRejected: approvals === 0 && refusals === plan.u - step.corruptSignatures,
                honestApprovals: approvals,
                honestRefusals: refusals,
              });
          }
        }
      }
    }
    if (recorder.summary().status !== "PASS")
      throw new Error("Security suite did not complete");
    manifest.status = "RUNNING";
    manifest.voteStatus = "COMPLETED";
    manifest.chain.acceptedCountAfter = String(
      await contract.acceptedVoteCount(),
    );
    updateSummary();
    console.log(
      `TN3 extended ${plan.caseId}: PASS; checked=${plan.measuredAttempts}; control=PASS`,
    );
  } catch (error) {
    manifest.status = "FAILED";
    manifest.voteStatus = "FAILED";
    manifest.failureReason = error.message;
    updateSummary();
    throw error;
  }
}

module.exports = { main };
