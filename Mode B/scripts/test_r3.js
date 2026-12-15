"use strict";

// Ephemeral chain, real proofs and an in-memory CID fixture. No election data
// files/deployment addresses are changed. Build both R3 circuits first.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { ethers } = require("hardhat");
const { groth16 } = require("snarkjs");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const {
  prove,
  solidityProof,
  readTotals,
  createDiscreteLogSolver,
} = require("../utils/tally");
const { aggregateAcceptedBallots } = require("../utils/aggregation");
const { hashCiphertext, hashElectionId } = require("../utils/ballot");

async function main() {
  async function endAtDeadline(election) {
    await ethers.provider.send("evm_setNextBlockTimestamp", [Number((await election.info()).endDate)]);
    await (await election.endElection()).wait();
  }
  const bj = await buildBabyjub();
  const poseidon = await buildPoseidon();
  const F = bj.F,
    q = bj.subOrder;
  const coords = (p) => p.map((v) => F.toObject(v).toString());
  const point = (n) => bj.mulPointEscalar(bj.Base8, BigInt(n));
  const pk = point(4567);
  const [admin, ...others] = await ethers.getSigners();
  const trustees = others.slice(0, 3),
    aggregator = others[3],
    outsider = others[4];
  const shares = [4690n, 4813n, 4936n]; // f(x) = 4567 + 123*x
  const zeroProof = [
    [0, 0],
    [
      [0, 0],
      [0, 0],
    ],
    [0, 0],
  ];
  const read = (file) => fs.readFileSync(file, "utf8");
  const rootDir = path.resolve(__dirname, "..");
  const circuit = (name) => path.join(rootDir, "circuits/build", name);
  const proveRaw = (name, input) =>
    groth16.fullProve(
      input,
      path.join(circuit(name), `${name}_js/${name}.wasm`),
      path.join(circuit(name), `${name}.zkey`),
    );
  assert.equal(
    JSON.parse(
      read(
        path.join(circuit("PartialDecryption"), "PartialDecryption_vkey.json"),
      ),
    ).nPublic,
    12,
  );
  assert.equal(
    JSON.parse(
      read(path.join(circuit("TallyValidity"), "TallyValidity_vkey.json")),
    ).nPublic,
    19,
  );

  const ballots = new Map();
  function ballot(messages) {
    const ct = { C1x: [], C1y: [], C2x: [], C2y: [] };
    for (let j = 0; j < 2; j++) {
      const r = BigInt(j === 0 ? 7 : 11);
      const c1 = coords(point(r));
      const c2 = coords(
        bj.addPoint(point(messages[j]), bj.mulPointEscalar(pk, r)),
      );
      ct.C1x.push(c1[0]);
      ct.C1y.push(c1[1]);
      ct.C2x.push(c2[0]);
      ct.C2y.push(c2[1]);
    }
    return ct;
  }
  const messages = [
    [1, 0],
    [1, 0],
    [0, 1],
  ];
  messages.forEach((m, i) => ballots.set(`ipfs://fixture-${i}`, ballot(m)));
  const fetchBallot = async (cid) => {
    if (!ballots.has(cid)) throw new Error("Missing CID");
    return ballots.get(cid);
  };
  const partialVerifier = await (await ethers.getContractFactory("PartialDecryptionVerifier")).deploy();
  const voteVerifier = await (await ethers.getContractFactory("VoteProofCombinedVerifier")).deploy();
  await partialVerifier.waitForDeployment(); await voteVerifier.waitForDeployment();
  const electionHash = hashElectionId(poseidon, "R3-test");
  const depth = [...read(path.join(circuit("VoteProofCombined"), "VoteProofCombined.sym")).matchAll(/,main\.pathElements\[(\d+)\]/g)].length;
  const voterSecrets = [12345n, 12346n, 12347n];
  const H = values => poseidon.F.toObject(poseidon(values));
  const leaves = Array(2 ** depth).fill(0n);
  voterSecrets.forEach((sk,i) => { leaves[i] = H(coords(point(sk)).map(BigInt)); });
  const layers = [leaves];
  for (let k=0; k<depth; k++) {
    const previous=layers[k], next=[];
    for (let j=0; j<previous.length; j+=2) next.push(H([previous[j],previous[j+1]]));
    layers.push(next);
  }
  const registeredRoot = layers[depth][0];
  const voteProofs = new Map();
  async function submitFixtureVote(contract, i) {
    const cid = `ipfs://fixture-${i}`;
    if (!voteProofs.has(i)) {
      const key = coords(pk);
      voteProofs.set(i, await prove("VoteProofCombined", {
        sk: String(voterSecrets[i]), hash_pk: String(leaves[i]), root: String(registeredRoot),
        pathElements: Array.from({length: depth}, (_,k) => String(layers[k][(i >> k)^1])),
        pathIndices: Array.from({length: depth}, (_,k) => String((i >> k)&1)),
        election_hash: String(electionHash), PKx:key[0], PKy:key[1],
        r:["7","11"], m:messages[i].map(String), ...ballots.get(cid),
      }));
    }
    const result = voteProofs.get(i);
    await (await contract.submitVoteWithProof(...solidityProof(result.proof), result.publicSignals,
      ethers.toBeHex(BigInt(result.publicSignals[0]),32),
      ethers.toBeHex(BigInt(result.publicSignals[1]),32),cid)).wait();
  }
  async function setup(votes = 3) {
    const contract = await (
      await ethers.getContractFactory("E_Voting")
    ).deploy(partialVerifier.target, voteVerifier.target);
    await contract.waitForDeployment();
    await (
      await contract.setElectionInfo("R3-test", "R3 regression", 0, Number((await ethers.provider.getBlock("latest")).timestamp) + 86400)
    ).wait();
    await (await contract.addCandidate("A")).wait();
    await (await contract.addCandidate("B")).wait();
    await (await contract.setMerkleRoot(ethers.toBeHex(registeredRoot, 32))).wait();
    await (await contract.setElectionCryptoParams(electionHash, ...coords(pk))).wait();
    await assert.rejects(
      contract.startElection(),
      /Trustee keys not configured/,
    );
    await (
      await contract.registerTrustees(trustees.map((t) => t.address))
    ).wait();
    await assert.rejects(
      contract.registerTrustees(trustees.map((t) => t.address)),
      /Already initialized/,
    );
    for (let i = 0; i < 3; i++) {
      await (
        await contract.setTrusteePublicKey(
          trustees[i].address,
          ...coords(point(shares[i])),
        )
      ).wait();
    }
    await (await contract.setAggregator(aggregator.address)).wait();
    await (await contract.startElection()).wait();
    for (let i = 0; i < votes; i++) await submitFixtureVote(contract, i);
    return contract;
  }
  function submitPartial(c, i, result, D) {
    return c
      .connect(trustees[i])
      .submitPartialDecryption(...result.args, result.binding, D);
  }
  const selected = trustees.slice(0, 2).map((t) => t.address);
  const contract = await setup();
  const c1 = [coords(point(21)), coords(point(33))];
  const c2 = [coords(point(21n * 4567n + 2n)), coords(point(33n * 4567n + 1n))];
  await assert.rejects(
    contract.connect(aggregator).publishAllCipherTotals(c1, c2),
    /Election not ended/,
  );
  await assert.rejects(
    contract.revealResults([2, 1], selected, ...zeroProof, 0),
    /Election not ended/,
  );
  await assert.rejects(
    contract.connect(trustees[0]).submitPartialDecryption(...zeroProof, 0, c1),
    /Election not ended/,
  );
  await endAtDeadline(contract);
  await assert.rejects(
    contract.connect(trustees[0]).submitPartialDecryption(...zeroProof, 0, c1),
    /Totals not published/,
  );
  await assert.rejects(
    contract.setTrusteePublicKey(trustees[0].address, ...coords(point(2))),
    /configuration locked/,
  );
  await assert.rejects(
    contract.registerTrustees(trustees.map((t) => t.address)),
    /configuration locked/,
  );
  await assert.rejects(
    contract.setAggregator(outsider.address),
    /configuration locked/,
  );
  await assert.rejects(
    contract.connect(outsider).publishAllCipherTotals(c1, c2),
    /aggregator only/,
  );
  await assert.rejects(
    contract.connect(aggregator).publishAllCipherTotals(c1.slice(0, 1), c2),
    /Length mismatch/,
  );
  const badPoint = structuredClone(c1);
  badPoint[0] = ["1", "1"];
  await assert.rejects(
    contract.connect(aggregator).publishAllCipherTotals(badPoint, c2),
    /Point not on curve/,
  );
  assert.equal(await contract.totalsPublished(), false);
  await assert.rejects(
    aggregateAcceptedBallots(contract, async () => {
      throw new Error("CID unavailable");
    }),
    /CID unavailable/,
  );
  await assert.rejects(
    aggregateAcceptedBallots(contract, async () => ballot([0, 0])),
    /CID hash mismatch/,
  );
  const aggregate = await aggregateAcceptedBallots(contract, fetchBallot);
  assert.equal(
    aggregate.validVotes,
    3,
    "Repeated ciphertexts from distinct ballots must both count",
  );
  assert.deepEqual(
    aggregate.C1_total_x,
    c1.map((p) => p[0]),
  );
  assert.deepEqual(
    aggregate.C2_total_x,
    c2.map((p) => p[0]),
  );
  await (
    await contract.connect(aggregator).publishAllCipherTotals(c1, c2)
  ).wait();
  await assert.rejects(
    contract.connect(aggregator).publishAllCipherTotals(c1, c2),
    /Totals already published/,
  );
  console.log(
    "PASS: ended phase, registered keys and immutable totals; complete CID-checked aggregation handles duplicate ciphertexts",
  );

  const { context, C1, C2 } = await readTotals(contract);
  function partialInput(index, domain = context, ciphertext = C1) {
    const D = ciphertext.map((p) =>
      coords(
        bj.mulPointEscalar(
          p.map((v) => F.e(v)),
          shares[index],
        ),
      ),
    );
    const key = coords(point(shares[index]));
    return {
      context: domain,
      PKx: key[0],
      PKy: key[1],
      s_i: String(shares[index]),
      C1x: ciphertext.map((p) => p[0]),
      C1y: ciphertext.map((p) => p[1]),
      Dx: D.map((p) => p[0]),
      Dy: D.map((p) => p[1]),
    };
  }
  const input1 = partialInput(0),
    input2 = partialInput(1);
  const D1 = input1.Dx.map((x, j) => [x, input1.Dy[j]]);
  const D2 = input2.Dx.map((x, j) => [x, input2.Dy[j]]);
  const p1 = await prove("PartialDecryption", input1);
  const p2 = await prove("PartialDecryption", input2);
  const wrong = structuredClone(D1);
  wrong[0] = coords(point(1));
  await assert.rejects(
    submitPartial(contract, 0, p1, wrong),
    /Invalid partial proof/,
  );
  await assert.rejects(
    submitPartial(contract, 0, p1, [...D1].reverse()),
    /Invalid partial proof/,
  );
  await assert.rejects(
    submitPartial(contract, 1, p1, D1),
    /Invalid partial proof/,
  );
  await assert.rejects(
    submitPartial(contract, 0, p1, D1.slice(0, 1)),
    /Length mismatch/,
  );
  await assert.rejects(
    contract
      .connect(outsider)
      .submitPartialDecryption(...p1.args, p1.binding, D1),
    /Not trustee/,
  );
  await assert.rejects(
    submitPartial(contract, 0, { args: zeroProof, binding: p1.binding }, D1),
    /Invalid partial proof/,
  );
  const domainProof = await prove(
    "PartialDecryption",
    partialInput(0, String(BigInt(context) + 1n)),
  );
  await assert.rejects(
    submitPartial(contract, 0, domainProof, D1),
    /Invalid partial proof/,
  );
  const otherC1 = [coords(point(29)), coords(point(31))];
  const otherInput = partialInput(0, context, otherC1);
  const otherProof = await prove("PartialDecryption", otherInput);
  await assert.rejects(
    submitPartial(
      contract,
      0,
      otherProof,
      otherInput.Dx.map((x, j) => [x, otherInput.Dy[j]]),
    ),
    /Invalid partial proof/,
  );
  const alias = { ...input1, s_i: String(shares[0] + q) };
  await assert.rejects(
    proveRaw("PartialDecryption", alias),
    /Assert Failed|Error in template/,
  );
  const invalidD = structuredClone(input1);
  invalidD.Dx[0] = "1";
  await assert.rejects(
    proveRaw("PartialDecryption", invalidD),
    /Assert Failed|Error in template/,
  );
  const torsion = structuredClone(input1);
  torsion.C1x[0] = "0";
  torsion.C1y[0] = String(F.p - 1n);
  torsion.Dx[0] = "0";
  torsion.Dy[0] = "1"; // share 4690 is even
  await assert.rejects(
    proveRaw("PartialDecryption", torsion),
    /Assert Failed|Error in template/,
  );
  assert.equal(await contract.thresholdCount(), 0n);
  assert.equal(await contract.hasPublished(trustees[0].address), false);
  await (await submitPartial(contract, 0, p1, D1)).wait();
  await assert.rejects(
    contract.revealResults([2, 1], selected, ...zeroProof, 0),
    /Not enough partial decryptions/,
  );
  await (await submitPartial(contract, 1, p2, D2)).wait();
  await assert.rejects(submitPartial(contract, 0, p1, D1), /Already published/);
  assert.equal(await contract.thresholdCount(), 2n);
  console.log(
    "PASS: per-candidate partials bind PK/C1/D/domain; invalid, reused, swapped and non-subgroup statements rejected atomically",
  );

  const lambda = Array.from(await contract.lagrangeWeights(selected), String);
  assert.deepEqual(lambda, ["2", String(q - 1n)]);
  for (const pair of [
    [0, 2],
    [1, 2],
  ]) {
    const ws = await contract.lagrangeWeights(
      pair.map((i) => trustees[i].address),
    );
    assert.equal(
      (shares[pair[0]] * ws[0] + shares[pair[1]] * ws[1]) % q,
      4567n,
    );
  }
  const tallyInput = {
    context,
    maxVotes: "3",
    C2x: C2.map((p) => p[0]),
    C2y: C2.map((p) => p[1]),
    Dx: C2.map((_, j) => [D1[j][0], D2[j][0]]),
    Dy: C2.map((_, j) => [D1[j][1], D2[j][1]]),
    lambda,
    counts: ["2", "1"],
  };
  const tp = await prove("TallyValidity", tallyInput);
  const tallyVerifier = await ethers.getContractAt(
    "TallyVerifierOnChain",
    await contract.tallyVerifier(),
  );
  assert.equal(
    await tallyVerifier.verifyBoundProof(...tp.args, tp.publicSignals),
    true,
  );
  assert.equal(
    await contract.resultRevealed(),
    false,
    "Standalone verification cannot publish results",
  );
  await assert.rejects(
    contract.revealResults([1, 2], selected, ...tp.args, tp.binding),
    /Invalid tally proof/,
  );
  await assert.rejects(
    contract.revealResults([4, 1], selected, ...tp.args, tp.binding),
    /Count exceeds ballots/,
  );
  await assert.rejects(
    contract.revealResults([2, 1], selected, ...zeroProof, tp.binding),
    /Invalid tally proof/,
  );
  await assert.rejects(
    contract.revealResults(
      [2, 1],
      [selected[0], selected[0]],
      ...tp.args,
      tp.binding,
    ),
    /Duplicate trustees/,
  );
  await assert.rejects(
    contract.revealResults(
      [2, 1],
      [selected[0], trustees[2].address],
      ...tp.args,
      tp.binding,
    ),
    /Missing trustee partial/,
  );
  await assert.rejects(
    contract.revealResults(
      [2, 1],
      [...selected].reverse(),
      ...tp.args,
      tp.binding,
    ),
    /Invalid tally proof/,
  );
  await assert.rejects(
    contract
      .connect(outsider)
      .revealResults([2, 1], selected, ...tp.args, tp.binding),
    /Not authorized/,
  );
  await assert.rejects(
    proveRaw("TallyValidity", { ...tallyInput, counts: ["1", "2"] }),
    /Assert Failed|Error in template/,
  );
  await assert.rejects(
    proveRaw("TallyValidity", { ...tallyInput, maxVotes: "1" }),
    /Assert Failed|Error in template/,
  );
  const forged = structuredClone(tallyInput);
  forged.lambda = ["1", "1"];
  for (let j = 0; j < 2; j++) {
    const sum = bj.addPoint(
      D1[j].map((v) => F.e(v)),
      D2[j].map((v) => F.e(v)),
    );
    const fakeC2 = coords(bj.addPoint(sum, point(tallyInput.counts[j])));
    forged.C2x[j] = fakeC2[0];
    forged.C2y[j] = fakeC2[1];
  }
  const forgedTally = await prove("TallyValidity", forged);
  await assert.rejects(
    contract.revealResults(
      [2, 1],
      selected,
      ...forgedTally.args,
      forgedTally.binding,
    ),
    /Invalid tally proof/,
  );
  assert.equal(await contract.resultRevealed(), false);
  assert.equal(await contract.selectionsPerBallot(), 1n);
  for (const counts of [[3, 3], [1, 0]]) {
    await assert.rejects(
      contract.revealResults(counts, selected, ...tp.args, tp.binding),
      /Count sum mismatch/,
    );
    const wrongSum = structuredClone(tallyInput);
    wrongSum.counts = counts.map(String);
    for (let j = 0; j < 2; j++) {
      const mask = bj.addPoint(
        bj.mulPointEscalar(D1[j].map(v => F.e(v)), 2n),
        bj.mulPointEscalar(D2[j].map(v => F.e(v)), q - 1n),
      );
      const ct = coords(bj.addPoint(mask, point(counts[j])));
      wrongSum.C2x[j] = ct[0]; wrongSum.C2y[j] = ct[1];
    }
    // Each candidate equation and range is valid; only conservation fails.
    await assert.rejects(proveRaw("TallyValidity", wrongSum), /Assert Failed|Error in template/);
  }
  console.log("PASS: circuit and contract reject both over-counted and under-counted totals");
  await (
    await contract.revealResults([2, 1], selected, ...tp.args, tp.binding)
  ).wait();
  assert.equal((await contract.candidates(0)).voteCount, 2n);
  assert.equal((await contract.candidates(1)).voteCount, 1n);
  await assert.rejects(
    contract.revealResults([2, 1], selected, ...tp.args, tp.binding),
    /Results already revealed/,
  );
  console.log(
    "PASS: tally binds stored C2/D, derived Lagrange weights and bounded counts; wrong statements rejected; results written once",
  );

  // The old two-transaction proof/publish API and proofless reveal cannot write.
  for (const fragment of [
    "verifyPartialProof(uint256[2],uint256[2][2],uint256[2],uint256[1])",
    "publishPartialDecryption(uint256[2][])",
    "revealResults(uint256[])",
  ]) {
    const abi = new ethers.Interface([`function ${fragment}`]);
    assert.equal(contract.interface.hasFunction(fragment), false);
    const args = fragment.startsWith("verify")
      ? [...zeroProof, [1]]
      : fragment.startsWith("publish")
      ? [D1]
      : [[999, 111]];
    await assert.rejects(
      (fragment.startsWith("reveal") ? admin : trustees[0]).sendTransaction({
        to: contract.target,
        data: abi.encodeFunctionData(fragment, args),
      }),
    );
  }
  const second = await setup();
  await endAtDeadline(second);
  await (
    await second.connect(aggregator).publishAllCipherTotals(c1, c2)
  ).wait();
  await assert.rejects(
    submitPartial(second, 0, p1, D1),
    /Invalid partial proof/,
  );
  console.log(
    "PASS: legacy bypasses and cross-deployment partial-proof replay rejected",
  );

  const solve = createDiscreteLogSolver(bj, 100001);
  for (const n of [0, 1, 10000, 10001, 100000, 100001])
    assert.equal(solve(point(n)), n);
  assert.throws(() => solve(point(100002)), /exceeds accepted ballot count/);
  const large = structuredClone(tallyInput);
  large.maxVotes = "10001";
  large.counts = ["10001", "0"];
  for (let j = 0; j < 2; j++) {
    const sum = bj.addPoint(
      bj.mulPointEscalar(
        D1[j].map((v) => F.e(v)),
        2n,
      ),
      bj.mulPointEscalar(
        D2[j].map((v) => F.e(v)),
        q - 1n,
      ),
    );
    const ct = coords(bj.addPoint(sum, point(large.counts[j])));
    large.C2x[j] = ct[0];
    large.C2y[j] = ct[1];
  }
  await prove("TallyValidity", large);
  console.log(
    "PASS: BSGS through 100001 votes, explicit out-of-range failure; real tally proof for 10001 votes",
  );

  const empty = await setup(0);
  await endAtDeadline(empty);
  const identity = [
    ["0", "1"],
    ["0", "1"],
  ];
  await (
    await empty.connect(aggregator).publishAllCipherTotals(identity, identity)
  ).wait();
  const emptyContext = String(await empty.decryptionContext());
  for (let i = 0; i < 2; i++) {
    const result = await prove(
      "PartialDecryption",
      partialInput(i, emptyContext, identity),
    );
    await (await submitPartial(empty, i, result, identity)).wait();
  }
  const et = await prove("TallyValidity", {
    context: emptyContext,
    maxVotes: "0",
    C2x: ["0", "0"],
    C2y: ["1", "1"],
    Dx: [
      ["0", "0"],
      ["0", "0"],
    ],
    Dy: [
      ["1", "1"],
      ["1", "1"],
    ],
    lambda,
    counts: ["0", "0"],
  });
  await (
    await empty.revealResults([0, 0], selected, ...et.args, et.binding)
  ).wait();
  assert.equal((await empty.candidates(0)).voteCount, 0n);
  console.log(
    "PASS: empty election and identity ciphertext/partials produce a verified zero tally",
  );

  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "mode-b-r3-prepare-"));
  try {
    for (const file of [
      "scripts/prepare.js",
      "circuits/VoteProofCombined.circom",
      "circuits/PartialDecryption.circom",
      "circuits/TallyValidity.circom",
      "circuits/DecryptionPrimitives.circom",
      "scripts/gen_voter.js",
      "scripts/prepare_voters.js",
      "test/register.js",
      "test/vote.js",
    ]) {
      const dest = path.join(fixture, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(rootDir, file), dest);
    }
    for (let i = 0; i < 2; i++)
      execFileSync(process.execPath, [
        path.join(fixture, "scripts/prepare.js"),
        "16",
        "4",
        "2",
      ]);
    assert.match(
      read(path.join(fixture, "circuits/PartialDecryption.circom")),
      /public \[context, PKx, PKy, C1x, C1y, Dx, Dy\].*PartialDecryptionProof\(4\)/,
    );
    assert.match(
      read(path.join(fixture, "circuits/TallyValidity.circom")),
      /public \[context, maxVotes, C2x, C2y, Dx, Dy, lambda, counts\].*BatchTallyValidity\(2, 4, 2\)/,
    );
    execFileSync("circom", [path.join(fixture, "circuits/TallyValidity.circom"),
      "--wasm", "-l", path.join(rootDir, "node_modules"), "-o", fixture]);
    const calculator = await require(path.join(fixture, "TallyValidity_js/witness_calculator.js"))(
      fs.readFileSync(path.join(fixture, "TallyValidity_js/TallyValidity.wasm")),
    );
    const multi = {
      context, maxVotes: "3", lambda, counts: ["3", "2", "1", "0"],
      C2x: [], C2y: [],
      Dx: Array.from({ length: 4 }, () => [D1[0][0], D2[0][0]]),
      Dy: Array.from({ length: 4 }, () => [D1[0][1], D2[0][1]]),
    };
    const mask = point(21n * 4567n);
    function setMultiCiphertext() {
      multi.C2x = []; multi.C2y = [];
      for (const count of multi.counts) {
        const p = coords(bj.addPoint(mask, point(count)));
        multi.C2x.push(p[0]); multi.C2y.push(p[1]);
      }
    }
    setMultiCiphertext();
    await calculator.calculateWitness(multi, true);
    multi.counts = ["3", "3", "1", "0"];
    setMultiCiphertext();
    await assert.rejects(calculator.calculateWitness(multi, true), /Assert Failed|Error in template/);
    console.log("PASS: compiled 4-candidate, 2-selection circuit accepts sum=6 for 3 ballots and rejects sum=7");
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
  console.log(
    "PASS: scenario generation retains all public bindings for both R3 circuits",
  );
  console.log("Mode B R3 regression tests: PASS");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
