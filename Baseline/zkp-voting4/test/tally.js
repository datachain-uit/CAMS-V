const { ethers } = require("ethers"); // ⚠️ ethers thuần
const fs = require("fs");
const { performance } = require("perf_hooks");

const {
  decryptAllBallots,
  calcVoteCount,
} = require("./utils.js");

const RPC_URL = "http://127.0.0.1:8545";
const CONTRACT_ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const CANDIDATES = 2;

const PRIVATE_KEY = "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0"

async function main() {
  const provider = new ethers.providers.JsonRpcProvider(RPC_URL);

  const artifact = JSON.parse(
    fs.readFileSync(
      "artifacts/contracts/ZKTreeVote.sol/ZKTreeVote.json",
      "utf8"
    )
  );

  const zktreevote = new ethers.Contract(
    CONTRACT_ADDRESS,
    artifact.abi,
    provider
  );

  const t6 = performance.now();

  const ballots = [];
  let i = 0;

  while (true) {
    try {
      const ballot = await zktreevote.ballots(i);
      ballots.push(ballot);
      i++;

      if (i % 500 === 0) {
        console.log(`Fetched ${i} ballots`);
      }
    } catch {
      break;
    }
  }

  const t7 = performance.now();
  console.log("Total ballots fetched:", ballots.length);

  const t8_start = performance.now();

  const decryptedBallots = decryptAllBallots(
    ballots,
    PRIVATE_KEY,
    CANDIDATES
  );

  const t8 = performance.now();

  const t9_start = performance.now();

  const result = calcVoteCount(decryptedBallots);

  const t9 = performance.now();

  console.log("Tally result:", result);

  console.log(
    `Tally timing: fetch=${(t7 - t6).toFixed(2)}ms ` +
    `decrypt=${(t8 - t8_start).toFixed(2)}ms ` +
    `count=${(t9 - t9_start).toFixed(2)}ms ` +
    `total=${(t9 - t6).toFixed(2)}ms`
  );

  fs.writeFileSync(
    "data/tally_result.json",
    JSON.stringify(
      {
        result,
        timing: {
          fetch: t7 - t6,
          decrypt: t8 - t8_start,
          count: t9 - t9_start,
          total: t9 - t6,
        },
      },
      null,
      2
    )
  );
}

main().catch(console.error);
