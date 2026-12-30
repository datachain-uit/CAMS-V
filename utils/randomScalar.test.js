"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { sampleScalar } = require("./randomScalar");

const block = x => Buffer.from(x.toString(16).padStart(64, "0"), "hex");
function sequence(values) {
  let index = 0;
  return n => { assert.equal(n, 32); assert(index < values.length, "unexpected extra draw"); return block(values[index++]); };
}

test("uniform coefficient range includes zero and rejects the incomplete tail", () => {
  const space = 1n << 256n, q = 7n, limit = space - space % q;
  assert.equal(sampleScalar(q, { randomBytes: sequence([limit, space - 1n, 0n]) }), 0n);
  assert.equal(sampleScalar(q, { randomBytes: sequence([limit - 1n]) }), 6n);
  for (let i = 0n; i < q; i++) assert.equal(sampleScalar(q, { randomBytes: sequence([i]) }), i);
});

test("encryption scalar samples uniformly from 1 through order minus 1", () => {
  const space = 1n << 256n, q = 7n, limit = space - space % (q - 1n);
  assert.equal(sampleScalar(q, { nonZero: true, randomBytes: sequence([limit, 0n]) }), 1n);
  assert.equal(sampleScalar(q, { nonZero: true, randomBytes: sequence([limit - 1n]) }), 6n);
  for (let i = 0n; i < q - 1n; i++) assert.equal(sampleScalar(q, { nonZero: true, randomBytes: sequence([i]) }), i + 1n);
});

test("reject invalid orders and broken randomness sources", () => {
  for (const q of [0n, 1n, (1n << 256n) + 1n]) assert.throws(() => sampleScalar(q), RangeError);
  assert.throws(() => sampleScalar(7n, { randomBytes: () => Buffer.alloc(31) }), /32 bytes/);
  assert.throws(() => sampleScalar(7n, { randomBytes: () => "not a buffer" }), /32 bytes/);
});
