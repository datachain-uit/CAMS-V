"use strict";

// Receipt gas comparison fixture. Run on a fresh local Hardhat chain with the
// same compiler settings and identical contract deployment order for both builds.
const { ethers } = require("hardhat");
const { buildBabyjub } = require("circomlibjs");

async function main() {
  const [admin, a, b, c] = await ethers.getSigners();
  const bj = await buildBabyjub();
  const point = (n) =>
    bj.mulPointEscalar(bj.Base8, BigInt(n)).map((x) => bj.F.toObject(x));
  const p = await (
    await ethers.getContractFactory("PartialDecryptionVerifier")
  ).deploy();
  const v = await (
    await ethers.getContractFactory("VoteProofCombinedVerifier")
  ).deploy();
  await p.waitForDeployment();
  await v.waitForDeployment();
  const election = await (
    await ethers.getContractFactory("E_Voting")
  ).deploy(p.target, v.target);
  await election.waitForDeployment();
  await (
    await election.setElectionInfo("gas-test", "Gas", 0, 9999999999)
  ).wait();
  for (const name of ["A", "B"])
    await (await election.addCandidate(name)).wait();
  await (await election.setMerkleRoot(ethers.toBeHex(123n, 32))).wait();
  await (await election.setElectionCryptoParams(456n, ...point(789))).wait();
  await (
    await election.registerTrustees([a.address, b.address, c.address], 2)
  ).wait();
  for (const [i, trustee] of [a, b, c].entries())
    await (
      await election.setTrusteePublicKey(trustee.address, ...point(100 + i))
    ).wait();
  await (await election.startElection()).wait();
  const results = [];
  for (let i = 1; i <= 11; i++) {
    const nullifier = ethers.toBeHex(BigInt(i), 32),
      hash = ethers.toBeHex(101n + BigInt(i), 32),
      cid = "ipfs://Qm" + "a".repeat(44);
    const digest = await election.getVoteApprovalDigest(nullifier, hash, cid);
    const signatures = await Promise.all(
      [a, b].map((s) => s.signMessage(ethers.getBytes(digest))),
    );
    const receipt = await (
      await election
        .connect(admin)
        .submitVoteWithTrusteeSignatures(nullifier, hash, cid, signatures)
    ).wait();
    results.push(Number(receipt.gasUsed));
  }
  const measured = results.slice(1);
  console.log(
    "RELAY_GAS " +
      JSON.stringify({
        warmup: results[0],
        gas: measured,
        mean: measured.reduce((x, y) => x + y, 0) / measured.length,
      }),
  );
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
