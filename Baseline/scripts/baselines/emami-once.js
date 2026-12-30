"use strict";

// Same protocol, circuit and measurement as emami.js. Only the contract differs:
// it creates the batch verifier once, at deployment.
module.exports = {
  ...require("./emami"),
  contract: "contracts/VoteContainerOnce.sol:VoteContainerOnce",
};
