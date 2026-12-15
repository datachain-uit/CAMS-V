"use strict";

const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const { hashCiphertext } = require("./voteAcceptance");

async function aggregateAcceptedBallots(contract, fetchBallot) {
  if (BigInt((await contract.info()).status) !== 2n)
    throw new Error("Election not ended");
  const babyjub = await buildBabyjub();
  const poseidon = await buildPoseidon();
  const { F } = babyjub;
  const nCandidates = Number(await contract.getCandidateCount());
  const C1 = Array.from({ length: nCandidates }, () => [F.e(0), F.e(1)]);
  const C2 = Array.from({ length: nCandidates }, () => [F.e(0), F.e(1)]);
  const latest = await contract.runner.provider.getBlockNumber();
  let validVotes = 0;
  for (let from = 0; from <= latest; from += 50) {
    const events = await contract.queryFilter(
      contract.filters.VotePublished(),
      from,
      Math.min(from + 49, latest),
    );
    for (const event of events) {
      const ballot = await fetchBallot(event.args.cid);
      if (
        hashCiphertext(poseidon, ballot, nCandidates) !==
        BigInt(event.args.hashCipher)
      ) {
        throw new Error("Accepted ballot CID hash mismatch");
      }
      for (let j = 0; j < nCandidates; j++) {
        const a = [F.e(ballot.C1x[j]), F.e(ballot.C1y[j])];
        const b = [F.e(ballot.C2x[j]), F.e(ballot.C2y[j])];
        if (!babyjub.inSubgroup(a) || !babyjub.inSubgroup(b))
          throw new Error("Invalid ciphertext point");
        C1[j] = babyjub.addPoint(C1[j], a);
        C2[j] = babyjub.addPoint(C2[j], b);
      }
      validVotes++;
    }
  }
  if (BigInt(validVotes) !== (await contract.acceptedVoteCount()))
    throw new Error("Incomplete ballot history");
  return {
    nCandidates,
    validVotes,
    C1_total_x: C1.map((p) => F.toObject(p[0]).toString()),
    C1_total_y: C1.map((p) => F.toObject(p[1]).toString()),
    C2_total_x: C2.map((p) => F.toObject(p[0]).toString()),
    C2_total_y: C2.map((p) => F.toObject(p[1]).toString()),
  };
}

// An honest decryption trustee must authorize the aggregate independently.
// Checking a valid partial-decryption proof alone does not authorize its input.
async function assertPublishedTotals(contract, C1, C2, fetchBallot) {
  try {
    const points = [
      ...(Array.isArray(C1) ? C1 : []),
      ...(Array.isArray(C2) ? C2 : []),
    ];
    if (
      !Array.isArray(C1) ||
      !Array.isArray(C2) ||
      C1.length !== C2.length ||
      points.some((point) => !Array.isArray(point) || point.length !== 2)
    ) {
      throw new Error("Malformed published totals");
    }
    const own = await aggregateAcceptedBallots(contract, fetchBallot);
    if (C1.length !== own.nCandidates) {
      throw new Error("Published candidate count differs from the election");
    }
    for (let j = 0; j < own.nCandidates; j++) {
      const expected = [
        own.C1_total_x[j],
        own.C1_total_y[j],
        own.C2_total_x[j],
        own.C2_total_y[j],
      ];
      const published = [...C1[j], ...C2[j]];
      if (published.some((value, i) => BigInt(value) !== BigInt(expected[i]))) {
        throw new Error(
          `Published total for candidate ${
            j + 1
          } differs from accepted ballots`,
        );
      }
    }
    return own;
  } catch (error) {
    throw new Error(`Refuse to decrypt: ${error.message}`, { cause: error });
  }
}

module.exports = { aggregateAcceptedBallots, assertPublishedTotals };
