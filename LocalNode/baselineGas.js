"use strict";

// Apply the Amsterdam transaction limit only to a baseline worker's Hardhat
// runtime. Baseline sources and the gas used by receipts are unchanged.
const Module = require("node:module");
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const loaded = originalLoad.apply(this, arguments);
  if (request === "hardhat" && loaded?.config?.networks?.localhost) {
    loaded.config.networks.localhost.gas = 80000000;
    if (loaded.network?.name === "localhost") loaded.network.config.gas = 80000000;
  }
  return loaded;
};
