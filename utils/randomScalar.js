"use strict";

const crypto = require("node:crypto");
const SPACE = 1n << 256n;

// Rejection sampling from uniformly random 256-bit strings. Shamir polynomial
// coefficients use [0, order), while encryption scalars use [1, order).
function sampleScalar(order, { nonZero = false, randomBytes = crypto.randomBytes } = {}) {
  const q = BigInt(order);
  if (q < 2n || q > SPACE || typeof randomBytes !== "function")
    throw new RangeError("Invalid scalar order or randomness source");
  const range = nonZero ? q - 1n : q;
  const limit = SPACE - SPACE % range;
  for (;;) {
    const bytes = randomBytes(32);
    if (!Buffer.isBuffer(bytes) || bytes.length !== 32)
      throw new Error("Scalar randomness source must return 32 bytes");
    const value = BigInt("0x" + bytes.toString("hex"));
    if (value < limit) return value % range + (nonZero ? 1n : 0n);
  }
}

module.exports = { sampleScalar };
