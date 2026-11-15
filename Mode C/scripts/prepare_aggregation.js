"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { getContract } = require("../configs/blockchain");
const { fetchBallotFromIPFS } = require("../utils/ipfs");
const { aggregateAcceptedBallots } = require("../utils/aggregation");

async function main() {
  const { votingContract } = await getContract(1);
  const aggregation = await aggregateAcceptedBallots(
    votingContract,
    fetchBallotFromIPFS,
  );
  fs.writeFileSync(
    path.join(__dirname, "../data/aggregation.json"),
    JSON.stringify(aggregation, null, 2),
  );
  console.log(`Aggregated all ${aggregation.validVotes} accepted ballots`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Prepare aggregation failed:", error);
    process.exit(1);
  });
