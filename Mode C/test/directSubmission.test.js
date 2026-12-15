"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { collectDirectApprovals, submitDirect } = require("../utils/directSubmission");
const { createVoteSubmitter } = require("./vote_modules/submit");

const packet = { votePayload: { nullifier: "n", hashCipherAll: "h", cid: "ipfs://test" } };
test("collect distinct approvals directly and submit once", async () => {
  const trustees = ["a", "b", "c"].map(address => ({ address, request: async input => { assert.equal(input, packet); return "sig-" + address; } }));
  let called = 0;
  const votingContract = { async submitVoteDirect(...args) {
    called++; assert.deepEqual(args, ["n", "h", "ipfs://test", ["sig-a", "sig-b"]]);
    return { async wait() { return { status: 1, gasUsed: 100n }; } };
  } };
  const result = await submitDirect({ packet, trustees, threshold: 2, votingContract });
  assert.equal(result.approvals.length, 2); assert.equal(called, 1);
  await assert.rejects(collectDirectApprovals({ packet, trustees: [trustees[0], trustees[0]], threshold: 2 }), /Duplicate/);
  await assert.rejects(collectDirectApprovals({ packet, trustees: trustees.map(t => ({ ...t, request: async () => { throw Error("offline"); } })), threshold: 2 }), /Insufficient/);
});

test("ballot runner selects the requested contract path", async () => {
  const calls = [];
  const contract = {};
  for (const method of ["submitVoteDirect", "submitVoteWithTrusteeSignatures"]) contract[method] = async (...args) => {
    calls.push({ method, args }); return { hash: "0xtx", data: "0x1234", async wait() { return { gasUsed: 25n, blockNumber: 1 }; } };
  };
  assert.throws(() => createVoteSubmitter(contract, "invalid"), /Unknown/);
  for (const method of ["submitVoteDirect", "submitVoteWithTrusteeSignatures"]) {
    const submit = createVoteSubmitter(contract, method);
    assert.equal((await submit(packet, ["sig"])).code, 0);
    assert.equal((await submit(packet, ["sig"])).code, 2);
  }
  assert.deepEqual(calls.map(c => c.method), ["submitVoteDirect", "submitVoteWithTrusteeSignatures"]);
});
