"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("./experiment");

test("selects one supported fork and forwards experiment options", () => {
  assert.deepEqual(parse(["--hardfork", "osaka", "--tn1", "--scenario", "BASE", "--ballots", "3"]),
    { hardfork: "osaka", target: "tn1", args: ["--scenario", "BASE", "--ballots", "3"] });
  assert.equal(parse(["--tn3-all"]).target, "tn3-all");
  assert.throws(() => parse(["--hardfork", "other", "--tn1"]), /hardfork/);
  assert.throws(() => parse(["--tn1", "--tn2"]), /one experiment/);
  assert.throws(() => parse(["--baseline", "--output", "/tmp/x"]), /automatically isolated/);
});
