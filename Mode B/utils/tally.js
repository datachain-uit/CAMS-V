"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { groth16 } = require("snarkjs");

function solidityProof(proof) {
  return [
    proof.pi_a.slice(0, 2),
    [
      [proof.pi_b[0][1], proof.pi_b[0][0]],
      [proof.pi_b[1][1], proof.pi_b[1][0]],
    ],
    proof.pi_c.slice(0, 2),
  ];
}

async function prove(name, input) {
  const dir = path.join(__dirname, "../circuits/build", name);
  const result = await groth16.fullProve(
    input,
    path.join(dir, `${name}_js/${name}.wasm`),
    path.join(dir, `${name}.zkey`),
  );
  const vkey = JSON.parse(
    fs.readFileSync(path.join(dir, `${name}_vkey.json`), "utf8"),
  );
  if (!(await groth16.verify(vkey, result.publicSignals, result.proof))) {
    throw new Error(`Invalid ${name} proof`);
  }
  return {
    ...result,
    args: solidityProof(result.proof),
    binding: result.publicSignals[0],
  };
}

// O(sqrt(maxVotes)) work/memory. The bound is the accepted ballot count, not a
// hard-coded 10,000. Verify the recovered candidate before returning it.
function createDiscreteLogSolver(babyjub, maxVotes) {
  const limit = Number(maxVotes);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 0xffffffff) {
    throw new Error("Invalid ballot count for discrete log");
  }
  const { F, Base8: G } = babyjub;
  const size = Math.ceil(Math.sqrt(limit + 1));
  const key = (p) => `${F.toObject(p[0])},${F.toObject(p[1])}`;
  const babies = new Map();
  let current = [F.e(0), F.e(1)];
  for (let j = 0; j < size; j++) {
    babies.set(key(current), j);
    current = babyjub.addPoint(current, G);
  }
  const stride = babyjub.mulPointEscalar(G, BigInt(size));
  const negativeStride = [F.neg(stride[0]), stride[1]];
  return (point) => {
    if (!babyjub.inSubgroup(point)) throw new Error("Invalid tally point");
    let giant = point;
    for (let i = 0; i * size <= limit; i++) {
      const j = babies.get(key(giant));
      if (j !== undefined) {
        const candidate = i * size + j;
        if (
          candidate <= limit &&
          key(babyjub.mulPointEscalar(G, BigInt(candidate))) === key(point)
        ) {
          return candidate;
        }
      }
      giant = babyjub.addPoint(giant, negativeStride);
    }
    throw new Error("Tally point exceeds accepted ballot count");
  };
}

async function readTotals(contract) {
  if (BigInt((await contract.info()).status) !== 2n)
    throw new Error("Election not ended");
  if (!(await contract.totalsPublished()))
    throw new Error("Totals not published");
  const count = Number(await contract.getCandidateCount());
  const C1 = [],
    C2 = [];
  for (let j = 0; j < count; j++) {
    C1.push(Array.from(await contract.c1Totals(j), String));
    C2.push(Array.from(await contract.c2Totals(j), String));
  }
  return { context: String(await contract.decryptionContext()), C1, C2 };
}

module.exports = { solidityProof, prove, createDiscreteLogSolver, readTotals };
