const { getContract } = require("../configs/blockchain");

async function main() {
  const { votingContract } = await getContract(0);
  const status = BigInt((await votingContract.info()).status);
  if (status === 1n) await (await votingContract.endElection()).wait();
  else if (status !== 2n) throw new Error("Election is not active");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
