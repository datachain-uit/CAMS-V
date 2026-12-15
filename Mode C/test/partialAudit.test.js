"use strict";

// Exercise the real per-mode aggregation checker and the actual partial.js
// control flow. Curves/hashes are real. Chain and IPFS fixtures are in memory.
// No secret key files, proofs, deployments or experiment outputs are changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const repository = path.resolve(__dirname, "../..");
const cryptoReady = Promise.all([buildBabyjub(), buildPoseidon()]);
const BALLOT_COUNT = Number(process.env.R5_BALLOTS || 3);
if (!Number.isInteger(BALLOT_COUNT) || BALLOT_COUNT < 2)
  throw new Error("R5_BALLOTS must be an integer >= 2");

async function fixture(mode, attack) {
  const [bj, poseidon] = await cryptoReady;
  const { F } = bj;
  const point = (n) => bj.mulPointEscalar(bj.Base8, BigInt(n));
  const coords = (p) => p.map((v) => F.toObject(v).toString());
  const root = path.join(repository, "Mode " + mode);
  const { hashCiphertext } = require(path.join(
    root,
    mode === "A" ? "utils/voteAcceptance" : "utils/ballot",
  ));
  const aggregation = require(path.join(root, "utils/aggregation"));
  const source = fs.readFileSync(path.join(root, "test/partial.js"), "utf8");
  const threshold =
    mode === "C" ? Number(source.match(/const THRESHOLD = (\d+);/)[1]) : 2;
  const total =
    mode === "C" ? Number(source.match(/const TOTAL_TRUSTEES = (\d+);/)[1]) : 3;
  const ciphertexts = new Map();
  const events = [];
  for (let i = 0; i < BALLOT_COUNT; i++) {
    const ct = { C1x: [], C1y: [], C2x: [], C2y: [] };
    for (let j = 0; j < 2; j++) {
      const r = BigInt(7 + 4 * i + 2 * j);
      const a = coords(point(r));
      const b = coords(point(r * 4567n + BigInt(i < 2 ? 1 - j : j)));
      ct.C1x.push(a[0]);
      ct.C1y.push(a[1]);
      ct.C2x.push(b[0]);
      ct.C2y.push(b[1]);
    }
    const cid = "ipfs://test-" + i;
    ciphertexts.set(cid, ct);
    events.push({
      blockNumber: 1 + i * 51,
      args: { cid, hashCipher: hashCiphertext(poseidon, ct, 2) },
    });
  }
  function sum(selected) {
    const result = { C1: [], C2: [] };
    for (const kind of ["C1", "C2"]) {
      for (let j = 0; j < 2; j++) {
        let value = [F.e(0), F.e(1)];
        for (const ct of selected)
          value = bj.addPoint(value, [
            F.e(ct[kind + "x"][j]),
            F.e(ct[kind + "y"][j]),
          ]);
        result[kind].push(coords(value));
      }
    }
    return result;
  }
  let published = sum([...ciphertexts.values()]);
  if (attack === "single-ballot")
    published = sum([ciphertexts.get("ipfs://test-0")]);
  if (attack === "missing-ballot")
    published = sum([...ciphertexts.values()].slice(0, -1));
  if (attack === "tamper-C2") published.C2[0] = coords(point(12345));
  if (attack === "tamper-second-candidate-C1")
    published.C1[1] = coords(point(12345));
  const counters = {
    audits: 0,
    fetches: 0,
    secretReads: 0,
    proofs: 0,
    submissions: 0,
    exits: [],
    errors: [],
  };
  const committed = new Set();
  const client = (index = 0) => ({
    runner: {
      provider: {
        async getBlockNumber() {
          return 1 + (BALLOT_COUNT - 1) * 51;
        },
      },
    },
    async info() {
      return { status: 2n };
    },
    async getCandidateCount() {
      return 2n;
    },
    async acceptedVoteCount() {
      return BigInt(BALLOT_COUNT);
    },
    filters: {
      VotePublished() {
        return {};
      },
    },
    async queryFilter(filter, from, to) {
      const history =
        attack === "incomplete-history" ? events.slice(0, -1) : events;
      return history.filter(
        (event) => event.blockNumber >= from && event.blockNumber <= to,
      );
    },
    async totalsPublished() {
      return true;
    },
    async c1Totals(j) {
      return published.C1[j];
    },
    async c2Totals(j) {
      return published.C2[j];
    },
    async decryptionContext() {
      return 42n;
    },
    async decryptionThreshold() {
      return BigInt(threshold);
    },
    async trusteeCount() {
      return BigInt(total);
    },
    async hasPublished(address) {
      return committed.has(address);
    },
    async thresholdCount() {
      return BigInt(committed.size);
    },
    async trusteePublicKeys(address) {
      const i = Number(address.slice("trustee-".length));
      return coords(point(1000 + (mode === "C" ? i : i - 1)));
    },
    async submitPartialDecryption() {
      assert.equal(
        counters.audits,
        counters.submissions + 1,
        "Every submission needs its own successful audit",
      );
      counters.submissions++;
      return {
        async wait() {
          committed.add("trustee-" + index);
          return { gasUsed: 123n };
        },
      };
    },
  });
  const fetchBallot = async (cid) => {
    counters.fetches++;
    if (attack === "unavailable-CID") throw new Error("CID unavailable");
    const ct = structuredClone(ciphertexts.get(cid));
    if (attack === "wrong-CID-content") ct.C2x[0] = coords(point(999))[0];
    return ct;
  };
  const mockFs = {
    existsSync() {
      return true;
    },
    readFileSync(file) {
      const match = String(file).match(/Trustee_(\d+)\.json$/);
      assert.ok(match, "Only trustee key files are read by the harness");
      assert.equal(
        counters.audits,
        counters.secretReads + 1,
        "Audit must precede each secret-share read",
      );
      counters.secretReads++;
      return JSON.stringify({ share: String(1000 + Number(match[1])) });
    },
  };
  const actualTally = require(path.join(root, "utils/tally"));
  const context = {
    __dirname: path.join(root, "test"),
    console: {
      log() {},
      error(label, error) {
        counters.errors.push(error);
      },
    },
    process: {
      exit(code) {
        counters.exits.push(code);
      },
    },
    require(name) {
      if (name === "node:fs") return mockFs;
      if (name === "circomlibjs")
        return {
          async buildBabyjub() {
            return bj;
          },
        };
      if (name === "../configs/blockchain")
        return {
          async getContract(index = 0) {
            return {
              votingContract: client(index),
              signer: { address: "trustee-" + index },
            };
          },
        };
      if (name === "../utils/ipfs") return { fetchBallotFromIPFS: fetchBallot };
      if (name === "../utils/aggregation")
        return {
          async assertPublishedTotals(...args) {
            const checked = await aggregation.assertPublishedTotals(...args);
            counters.audits++;
            return checked;
          },
        };
      if (name === "../utils/tally")
        return {
          readTotals: actualTally.readTotals,
          async prove(name, input) {
            assert.equal(name, "PartialDecryption");
            assert.equal(
              counters.audits,
              counters.proofs + 1,
              "Audit must precede each proof",
            );
            assert.equal(input.C1x.length, 2);
            counters.proofs++;
            return { args: [], binding: "42" };
          },
        };
      return require(name);
    },
  };
  await vm.runInNewContext(source, context, {
    filename: path.join(root, "test/partial.js"),
  });
  return { counters, threshold, aggregation, client, published, fetchBallot };
}

for (const mode of ["A", "B", "C"]) {
  test(`Mode ${mode}: honest total is independently checked before each trustee reads its share or proves`, async () => {
    const { counters, threshold } = await fixture(mode, "honest");
    assert.deepEqual(counters.exits, [0]);
    assert.equal(counters.errors.length, 0);
    assert.equal(counters.audits, threshold);
    assert.equal(counters.fetches, BALLOT_COUNT * threshold);
    assert.equal(counters.secretReads, threshold);
    assert.equal(counters.proofs, threshold);
    assert.equal(counters.submissions, threshold);
  });
  for (const attack of [
    "single-ballot",
    "missing-ballot",
    "tamper-C2",
    "tamper-second-candidate-C1",
    "unavailable-CID",
    "wrong-CID-content",
    "incomplete-history",
  ]) {
    test(`Mode ${mode}: ${attack} refuses before any secret access, proof or submission`, async () => {
      const { counters } = await fixture(mode, attack);
      assert.deepEqual(counters.exits, [1]);
      assert.equal(counters.errors.length, 1);
      assert.match(counters.errors[0].message, /^Refuse to decrypt:/);
      assert.equal(counters.secretReads, 0);
      assert.equal(counters.proofs, 0);
      assert.equal(counters.submissions, 0);
    });
  }
}
