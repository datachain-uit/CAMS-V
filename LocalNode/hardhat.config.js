"use strict";

// Separate experimental node. Localhost clients keep their existing compiler
// settings. This only controls the network's execution rules.
const hardfork = process.env.CAMS_TEST_HARDFORK || "amsterdam";
if (!["osaka", "amsterdam"].includes(hardfork)) throw new Error("Unsupported hardfork");
module.exports = {
  solidity: "0.8.20",
  networks: {
    hardhat: { chainId: 31337, hardfork, blockGasLimit: 100000000 },
  },
};
