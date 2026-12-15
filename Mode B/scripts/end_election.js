const { getContract } = require("../configs/blockchain");
const hre = require("hardhat");

async function main() {
  const { votingContract } = await getContract(0);
  const info = await votingContract.info();
  const status = BigInt(info.status);
  if (status === 1n) {
    const block = await hre.ethers.provider.getBlock("latest");
    const deadline = Number(info.endDate);
    if (block.timestamp < deadline) {
      if (process.env.CAMS_LOCAL_ADVANCE_TIME !== "1")
        throw new Error(`Voting deadline not reached (${deadline}). For a local Hardhat test only, set CAMS_LOCAL_ADVANCE_TIME=1.`);
      const network = await hre.ethers.provider.getNetwork();
      const client = await hre.ethers.provider.send("web3_clientVersion", []);
      if (network.chainId !== 31337n || !client.toLowerCase().includes("hardhat"))
        throw new Error("Time advancement is allowed only on a local Hardhat chain (31337)");
      await hre.ethers.provider.send("evm_setNextBlockTimestamp", [deadline]);
      console.log(`Local test only: advancing the next block to deadline ${deadline}`);
    }
    await (await votingContract.endElection()).wait();
  }
  else if (status !== 2n) throw new Error("Election is not active");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
