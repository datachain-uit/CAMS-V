"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("./experiment");

test("selects one supported fork and forwards experiment options", () => {
  assert.deepEqual(parse(["--hardfork", "osaka", "--e1", "--scenario", "BASE", "--ballots", "3"]),
    { hardfork: "osaka", target: "e1", args: ["--scenario", "BASE", "--ballots", "3"] });
  assert.equal(parse(["--e3-all"]).target, "e3-all");
  assert.throws(() => parse(["--hardfork", "other", "--e1"]), /hardfork/);
  assert.throws(() => parse(["--e1", "--e2"]), /one experiment/);
  assert.throws(() => parse(["--baseline", "--output", "/tmp/x"]), /automatically isolated/);
});
