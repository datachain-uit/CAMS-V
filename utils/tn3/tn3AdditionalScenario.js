"use strict";

// Local functional checks using the real deployed contracts, Groth16 proofs,
// IPFS and, for aggregate mismatch, each mode's actual trustee entry point.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");
const { sampleScalar } = require("../randomScalar");
const { gitInfo } = require("../provenance");
const security = require("./tn3Security");

const COLUMNS = [
  "trial",
  "step",
  "expected",
  "observed",
  "status",
  "txHash",
  "gasUsed",
  "acceptedBefore",
  "acceptedAfter",
  "nullifierUsed",
  "approvalCount",
  "submitter",
  "partialBefore",
  "partialAfter",
  "partialEventsBefore",
  "partialEventsAfter",
  "detail",
];
const csv = (value) =>
  value == null
    ? ""
    : /[",\n\r]/.test(String(value))
      ? '"' + String(value).replace(/"/g, '""') + '"'
      : String(value);

function runTrustee(command, root, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [command, "run", "test/partial.js", "--network", "localhost"],
      { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "",
      timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 120000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (status) => {
      clearTimeout(timer);
      resolve({ status, output, timedOut });
    });
  });
}

async function main(mode, root, env, plan) {
  const directory = env.CAMS_SETUP_RUN_DIR,
    token = env.CAMS_PIPELINE_TOKEN;
  if (!directory || !token) throw new Error("TN3 requires a reserved pipeline");
  const manifestFile = path.join(directory, "run.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile));
  if (
    manifest.pipeline?.owner !== token ||
    manifest.status !== "READY_FOR_VOTE"
  )
    throw new Error("Invalid TN3 reservation");
  const dep = createRequire(path.join(root, "package.json"));
  const hre = dep("hardhat"),
    { ethers } = hre,
    { groth16 } = dep("snarkjs");
  const { buildBabyjub, buildPoseidon } = dep("circomlibjs");
  const { getContract } = require(path.join(root, "configs/blockchain"));
  const { verifySetupArtifacts } = require(
    path.join(root, "utils/circuitSetup"),
  );
  const { uploadToIPFS, fetchBallotFromIPFS } = require(
    path.join(root, "utils/ipfs"),
  );
  const ballot = require(
    path.join(root, mode === "A" ? "utils/voteAcceptance" : "utils/ballot"),
  );
  verifySetupArtifacts(root, manifest.setup);
  const network = await ethers.provider.getNetwork();
  const client = await ethers.provider.send("web3_clientVersion", []);
  if (network.chainId !== 31337n || !client.toLowerCase().includes("hardhat"))
    throw new Error("TN3 additional scenarios require a local Hardhat node");
  const { votingContract: contract } = await getContract(0);
  const info = await contract.info();
  if (
    BigInt(info.status) !== 1n ||
    Number(await contract.getCandidateCount()) !== 2 ||
    Number(await contract.acceptedVoteCount()) !== 0
  )
    throw new Error("TN3 requires a fresh active BASE election");
  const bj = await buildBabyjub();
  const { F, Base8, subOrder } = bj;
  const coords = (p) => p.map((v) => F.toObject(v).toString());
  const poseidon = await buildPoseidon();
  const build = path.join(root, "circuits/build/VoteProofCombined");
  const vkey = JSON.parse(
    fs.readFileSync(path.join(build, "VoteProofCombined_vkey.json")),
  );
  const voters = JSON.parse(
    fs.readFileSync(path.join(root, "data/voter_data_for_db_1000.json")),
  );
  const secrets = JSON.parse(
    fs.readFileSync(path.join(root, "data/voter_secrets_for_script_1000.json")),
  );
  const map = new Map(
    voters
      .filter((v) => v.hashed_key != null)
      .map((v) => [String(v.hashed_key), v]),
  );
  const eligible = secrets.filter((s) => map.has(String(s.hashed_key)));
  if (
    map.size !== 1000 ||
    eligible.length < plan.trials + 1 ||
    vkey.nPublic !== 6
  )
    throw new Error("Missing BASE voter or proof fixtures");
  const official = [
    String(BigInt(info.merkleRoot)),
    String(await contract.electionHash()),
    String(await contract.epkX()),
    String(await contract.epkY()),
  ];
  const pk = official.slice(2).map((x) => F.e(x));
  const signers = await ethers.getSigners();
  let approvers, directEndpoints, relay;
  if (mode === "C") {
    if (
      Number(await contract.thresholdRequired()) !== plan.t ||
      Number(await contract.trusteeCount()) !== plan.u
    )
      throw new Error("Expected C(2/3)");
    const { createTrusteeApprover } = require(
      path.join(root, "utils/voteApproval"),
    );
    approvers = await Promise.all(
      signers
        .slice(1, plan.u + 1)
        .map((s) =>
          createTrusteeApprover(contract, s, vkey, fetchBallotFromIPFS),
        ),
    );
    directEndpoints = approvers.map((request, i) => ({
      address: signers[i + 1].address,
      request,
    }));
  } else
    relay =
      mode === "A"
        ? await ballot.createVoteSubmitter(contract, vkey, fetchBallotFromIPFS)
        : await ballot.createVoteSubmitter(contract, fetchBallotFromIPFS);
  async function createPacket(index) {
    const secret = eligible[index],
      voter = map.get(String(secret.hashed_key));
    const input = {
      sk: String(secret.sk_bjj),
      hash_pk: String(secret.hashed_key),
      root: official[0],
      pathElements: voter.merkle_proof.path_elements.map(String),
      pathIndices: voter.merkle_proof.path_indices.map(String),
      election_hash: official[1],
      PKx: official[2],
      PKy: official[3],
      m: index % 2 ? ["0", "1"] : ["1", "0"],
      r: [],
      C1x: [],
      C1y: [],
      C2x: [],
      C2y: [],
    };
    for (let j = 0; j < 2; j++) {
      const r = sampleScalar(subOrder, { nonZero: true });
      const a = coords(bj.mulPointEscalar(Base8, r));
      const b = coords(
        bj.addPoint(
          bj.mulPointEscalar(Base8, BigInt(input.m[j])),
          bj.mulPointEscalar(pk, r),
        ),
      );
      input.r.push(String(r));
      input.C1x.push(a[0]);
      input.C1y.push(a[1]);
      input.C2x.push(b[0]);
      input.C2y.push(b[1]);
    }
    const proof = await groth16.fullProve(
      input,
      path.join(build, "VoteProofCombined_js/VoteProofCombined.wasm"),
      path.join(build, "VoteProofCombined.zkey"),
    );
    if (!(await groth16.verify(vkey, proof.publicSignals, proof.proof)))
      throw new Error("Control ballot proof failed");
    const ciphertext = Object.fromEntries(
      ["C1x", "C1y", "C2x", "C2y"].map((k) => [k, input[k]]),
    );
    const cid = "ipfs://" + (await uploadToIPFS(JSON.stringify(ciphertext)));
    const fetched = await fetchBallotFromIPFS(cid);
    if (
      ballot.hashCiphertext(poseidon, fetched, 2) !==
      BigInt(proof.publicSignals[1])
    )
      throw new Error("Control ciphertext mismatch");
    return {
      ...proof,
      ciphertext,
      votePayload: {
        nullifier: ethers.toBeHex(BigInt(proof.publicSignals[0]), 32),
        hashCipherAll: ethers.toBeHex(BigInt(proof.publicSignals[1]), 32),
        cid,
      },
    };
  }
  async function relayPacket(packet) {
    const p = packet.votePayload;
    if (mode === "C") {
      const sigs = await Promise.all(
        approvers.slice(0, plan.t).map((a) => a(packet)),
      );
      return (
        await contract.submitVoteWithTrusteeSignatures(
          p.nullifier,
          p.hashCipherAll,
          p.cid,
          sigs,
        )
      ).wait();
    }
    const result = await relay(packet.proof, packet.publicSignals, {
      election_id: info.electionId,
      nullifier: packet.publicSignals[0],
      hashCipherAll: packet.publicSignals[1],
      ipfs_cid: p.cid,
    });
    if (result.code !== 0)
      throw new Error("Control ballot rejected: " + result.reason);
    return {
      hash: result.txHash,
      gasUsed: result.gasUsed,
      blockNumber: result.blockNumber,
      from: await signers[0].getAddress(),
    };
  }
  const results = [],
    accepted = [];
  const validationFile = path.join(directory, "validation.csv"),
    ballotsFile = path.join(directory, "ballots.csv");
  fs.writeFileSync(validationFile, COLUMNS.join(",") + "\n", { flag: "wx" });
  fs.writeFileSync(
    ballotsFile,
    "attempt,isWarmup,status,txHash,gasUsed,blockNumber,nullifier,cid\n",
    { flag: "wx" },
  );
  manifest.scope = security.SCOPE;
  manifest.validation = {
    plan,
    purpose:
      "Local functional checks using a real deployed contract, proof and IPFS. Not a performance benchmark.",
    summary: {
      status: "RUNNING",
      checked: 0,
      passed: 0,
      failed: 0,
      controlPassed: false,
      complete: false,
    },
  };
  manifest.planned = {
    measuredBallots: plan.measuredAttempts,
    warmupBallots: 1,
  };
  manifest.provenance = { git: gitInfo(root, env) };
  manifest.chain = {
    chainId: String(network.chainId),
    contractAddress: await contract.getAddress(),
  };
  const save = () =>
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  const record = (row) => {
    results.push(row);
    fs.appendFileSync(
      validationFile,
      COLUMNS.map((k) => csv(row[k])).join(",") + "\n",
    );
  };
  async function accept(index, direct) {
    const packet = await createPacket(index),
      before = await contract.acceptedVoteCount();
    let receipt,
      approvals = null;
    if (direct) {
      const { submitDirect } = require(
        path.join(root, "utils/directSubmission"),
      );
      const voter = signers[plan.u + 2];
      if (
        !voter ||
        voter.address.toLowerCase() === signers[0].address.toLowerCase()
      )
        throw new Error("Direct voter must not be CA");
      const result = await submitDirect({
        packet,
        votingContract: contract.connect(voter),
        trustees: directEndpoints,
        threshold: plan.t,
      });
      receipt = result.receipt;
      approvals = result.approvals;
      const events = receipt.logs
        .map((x) => {
          try {
            return contract.interface.parseLog(x);
          } catch (_) {
            return null;
          }
        })
        .filter(Boolean);
      if (
        !events.some(
          (e) =>
            e.name === "VoteSubmittedDirect" &&
            e.args.submitter.toLowerCase() === voter.address.toLowerCase(),
        ) ||
        String(receipt.from).toLowerCase() !== voter.address.toLowerCase() ||
        approvals.length !== plan.t
      )
        throw new Error("Direct path evidence mismatch");
    } else receipt = await relayPacket(packet);
    const after = await contract.acceptedVoteCount(),
      used = await contract.isNullifierUsed(packet.votePayload.nullifier);
    if (after !== before + 1n || !used || !receipt.hash)
      throw new Error("Accepted ballot state mismatch");
    accepted.push(packet);
    fs.appendFileSync(
      ballotsFile,
      [
        index + 1,
        index === 0,
        "ACCEPTED",
        receipt.hash,
        String(receipt.gasUsed),
        receipt.blockNumber,
        packet.votePayload.nullifier,
        packet.votePayload.cid,
      ]
        .map(csv)
        .join(",") + "\n",
    );
    return { receipt, before, after, used, approvals };
  }
  save();
  try {
    await accept(0, false);
    manifest.validation.summary.controlPassed = true;
    if (plan.caseId === "C_DIRECT_NO_CA") {
      for (let trial = 1; trial <= plan.trials; trial++) {
        const outcome = await accept(trial, true);
        record({
          trial,
          step: "VOTER_DIRECT",
          expected: "ACCEPTED",
          observed: "ACCEPTED",
          status: "PASS",
          txHash: outcome.receipt.hash,
          gasUsed: String(outcome.receipt.gasUsed),
          acceptedBefore: String(outcome.before),
          acceptedAfter: String(outcome.after),
          nullifierUsed: outcome.used,
          approvalCount: outcome.approvals.length,
          submitter: outcome.receipt.from,
          detail:
            "Direct transaction submitted by non-CA voter after trustee checks",
        });
      }
    } else {
      for (let trial = 1; trial <= plan.trials; trial++)
        await accept(trial, false);
      const deadline = Number(info.endDate);
      await ethers.provider.send("evm_setNextBlockTimestamp", [deadline]);
      await (await contract.endElection()).wait();
      const wrong = accepted[0].ciphertext;
      const c1 = wrong.C1x.map((x, i) => [x, wrong.C1y[i]]),
        c2 = wrong.C2x.map((x, i) => [x, wrong.C2y[i]]);
      const aggregator = mode === "C" ? signers[plan.u + 1] : signers[1];
      const published = await (
        await contract.connect(aggregator).publishAllCipherTotals(c1, c2)
      ).wait();
      for (let trial = 1; trial <= plan.trials; trial++) {
        const partialBefore = Number(await contract.thresholdCount());
        const eventsBefore = (
          await contract.queryFilter(
            contract.filters.PartialDecryptionSubmitted(),
          )
        ).length;
        const command = path.join(
          root,
          "node_modules/hardhat/internal/cli/bootstrap.js",
        );
        const run = await runTrustee(command, root, env);
        const output = run.output;
        const partialAfter = Number(await contract.thresholdCount());
        const eventsAfter = (
          await contract.queryFilter(
            contract.filters.PartialDecryptionSubmitted(),
          )
        ).length;
        const refused =
          !run.timedOut &&
          run.status !== 0 &&
          output.includes("Refuse to decrypt:") &&
          output.includes("differs from accepted ballots");
        const pass =
          refused &&
          partialBefore === 0 &&
          partialAfter === 0 &&
          eventsBefore === 0 &&
          eventsAfter === 0;
        record({
          trial,
          step: "TRUSTEE_AUDIT",
          expected: "REFUSE",
          observed: refused ? "REFUSE" : "UNEXPECTED",
          status: pass ? "PASS" : "FAIL",
          txHash: published.hash,
          partialBefore,
          partialAfter,
          partialEventsBefore: eventsBefore,
          partialEventsAfter: eventsAfter,
          detail:
            "Same published single-ballot aggregate, independent invocation of trustee script",
        });
        if (!pass)
          throw new Error(
            "Trustee did not reject the incorrect aggregate before partial publication",
          );
      }
    }
    manifest.validation.summary = {
      status: "PASS",
      checked: results.length,
      passed: results.length,
      failed: 0,
      controlPassed: true,
      complete: results.length === plan.trials,
    };
    if (!manifest.validation.summary.complete)
      throw new Error("TN3 checks incomplete");
    manifest.summary = {
      attempted: accepted.length,
      accepted: accepted.length,
      rejected: 0,
      errors: 0,
      measuredAttempts: plan.measuredAttempts,
      measuredAccepted: plan.measuredAttempts,
    };
    manifest.chain.acceptedCountAfter = String(
      await contract.acceptedVoteCount(),
    );
    manifest.voteStatus = "COMPLETED";
    manifest.status = "RUNNING";
    save();
    console.log(`TN3 ${plan.caseId}: PASS; ${results.length} checks`);
  } catch (error) {
    manifest.validation.summary = {
      status: "FAIL",
      checked: results.length,
      passed: results.filter((r) => r.status === "PASS").length,
      failed: Math.max(1, results.filter((r) => r.status !== "PASS").length),
      controlPassed: manifest.validation.summary.controlPassed,
      complete: false,
    };
    manifest.status = "FAILED";
    manifest.voteStatus = "FAILED";
    manifest.failureReason = error.message;
    save();
    throw error;
  }
}
module.exports = { main };
