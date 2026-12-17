const hre = require("hardhat");
const fs = require("fs");

const { mimcSpongecontract } = require("circomlibjs");

const SEED = "mimcsponge";
const TREE_LEVELS = 20;

async function main() {
  const signers = await hre.ethers.getSigners();
  const MiMCSponge = new hre.ethers.ContractFactory(
    mimcSpongecontract.abi,
    mimcSpongecontract.createCode(SEED, 220),
    signers[0],
  );
  const mimcsponge = await MiMCSponge.deploy();
  console.log(`MiMC sponge hasher address: ${mimcsponge.address}`);

  const Verifier = await ethers.getContractFactory("Verifier");
  const verifier = await Verifier.deploy();
  console.log(`Verifier address: ${verifier.address}`);

  const ZKTreeVote = await ethers.getContractFactory("ZKTreeVote");
  const zktreevote = await ZKTreeVote.deploy(
    TREE_LEVELS,
    mimcsponge.address,
    verifier.address,
    4,
  );
  console.log(`ZKTreeVote address: ${zktreevote.address}`);

  const data = {
    MS: mimcsponge.address,
    VS: verifier.address,
    ZK: zktreevote.address,
  };

  const jsonData = JSON.stringify(data);

  fs.writeFile("static/contracts.json", jsonData, "utf8", (err) => {
    if (err) {
      console.error("An error occurred while writing the file:", err);
    } else {
      console.log("JSON data has been successfully saved to file.");
    }
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
