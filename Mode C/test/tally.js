"use strict";

const THRESHOLD = 4;
const { performance } = require("node:perf_hooks");
const { buildBabyjub } = require("circomlibjs");
const { getContract } = require("../configs/blockchain");
const {
  readTotals,
  prove,
  createDiscreteLogSolver,
} = require("../utils/tally");

async function main() {
  const started = performance.now();
  const { votingContract } = await getContract(0);
  const { context, C2 } = await readTotals(votingContract);
  if (await votingContract.resultRevealed())
    throw new Error("Results already revealed");
  const babyjub = await buildBabyjub();
  const { F } = babyjub;
  const trustees = [];
  const threshold = Number(await votingContract.decryptionThreshold());
  if (threshold !== THRESHOLD)
    throw new Error("Prepared threshold differs from election");
  for (
    let i = 0;
    i < Number(await votingContract.trusteeKeysConfigured());
    i++
  ) {
    const trustee = await votingContract.registeredTrustees(i);
    if (await votingContract.hasPublished(trustee)) trustees.push(trustee);
  }
  if (trustees.length < threshold)
    throw new Error("Not enough verified trustee partials");
  const selected = trustees.slice(0, threshold);
  const lambda = Array.from(
    await votingContract.lagrangeWeights(selected),
    String,
  );
  const maxVotes = String(await votingContract.acceptedVoteCount());
  const solve = createDiscreteLogSolver(babyjub, maxVotes);
  const input = {
    context,
    maxVotes,
    C2x: C2.map((p) => p[0]),
    C2y: C2.map((p) => p[1]),
    Dx: [],
    Dy: [],
    lambda,
    counts: [],
  };
  for (let j = 0; j < C2.length; j++) {
    const D = await Promise.all(
      selected.map(async (t) =>
        Array.from(await votingContract.partialDecryptions(t, j), String),
      ),
    );
    input.Dx.push(D.map((p) => p[0]));
    input.Dy.push(D.map((p) => p[1]));
    const scaled = D.map((p, i) =>
      babyjub.mulPointEscalar(
        p.map((v) => F.e(v)),
        BigInt(lambda[i]),
      ),
    );
    const sum = scaled.reduce(
      (acc, p) => babyjub.addPoint(acc, p),
      [F.e(0), F.e(1)],
    );
    const M = babyjub.addPoint(
      C2[j].map((v) => F.e(v)),
      [F.neg(sum[0]), sum[1]],
    );
    input.counts.push(String(solve(M)));
  }
  const result = await prove("TallyValidity", input);
  const receipt = await (
    await votingContract.revealResults(
      input.counts,
      selected,
      ...result.args,
      result.binding,
    )
  ).wait();
  console.log("Verified final counts:", input.counts);
  console.log(
    `Tally gas=${receipt.gasUsed}; time=${(performance.now() - started).toFixed(
      2,
    )} ms`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Tally failed:", error);
    process.exit(1);
  });
