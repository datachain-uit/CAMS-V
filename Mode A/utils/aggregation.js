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

module.exports = { aggregateAcceptedBallots };
