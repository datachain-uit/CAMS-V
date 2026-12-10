"use strict";

const path = require("node:path");
const { behaviorFor } = require("../test/vote_modules/collector");

function readApprovalProfile(root, totalTrustees) {
  const config = JSON.parse(
    JSON.stringify(require(path.join(root, "test/experiment.config.js"))),
  );
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(config.scenarioId))
    throw new Error("Invalid approval profile scenarioId");
  for (const key of ["deadlineMs", "workerReadyTimeoutMs"])
    if (
      !Number.isSafeInteger(config[key]) ||
      config[key] <= 0 ||
      config[key] > 2147483647
    )
      throw new Error("Invalid approval profile " + key);
  if (
    !Number.isSafeInteger(config.seed) ||
    !config.defaultTrustee ||
    !config.trustees
  )
    throw new Error("Invalid approval profile seed/defaultTrustee/trustees");
  for (const id of Object.keys(config.trustees))
    if (!/^[1-9]\d*$/.test(id) || Number(id) > totalTrustees)
      throw new Error("Approval profile has an unknown trustee: " + id);
  for (let id = 1; id <= totalTrustees; id++) behaviorFor(config, id, 0);
  return config;
}

module.exports = { readApprovalProfile };
