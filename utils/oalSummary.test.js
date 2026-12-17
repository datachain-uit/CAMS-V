"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { stats } = require("../Baseline/scripts/baselines/common");

test("baseline OAL uses the same nearest-rank P95 as CAMS-V", () => {
  const values = Array.from({ length: 20 }, (_, i) => i + 1);
  const result = stats(values, { nearestRankP95: true });
  assert.equal(result.mean, 10.5);
  assert.equal(result.median, 10.5);
  assert.equal(result.p95, 19);
  assert.equal(stats([7], { nearestRankP95: true }).p95, 7);
});
