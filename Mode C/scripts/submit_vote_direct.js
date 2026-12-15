"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("hardhat");
const { getContract } = require("../configs/blockchain");
const { fetchBallotFromIPFS } = require("../utils/ipfs");
const { createTrusteeApprover } = require("../utils/voteApproval");
const { submitDirect } = require("../utils/directSubmission");

async function main() {
  const packetFile = process.env.CAMS_DIRECT_PACKET;
  if (!packetFile)
    throw new Error(
      "Set CAMS_DIRECT_PACKET to a JSON ballot packet prepared by the voter",
    );
  const senderIndex = Number(process.env.CAMS_DIRECT_SENDER_INDEX || 9);
  if (!Number.isSafeInteger(senderIndex) || senderIndex < 1)
    throw new Error("Invalid non-admin sender index");
  const packet = JSON.parse(fs.readFileSync(path.resolve(packetFile), "utf8"));
  const { votingContract, signer } = await getContract(senderIndex);
  if (!signer) throw new Error("Sender account is unavailable");
  const signers = await ethers.getSigners();
  const count = Number(await votingContract.trusteeCount());
  const threshold = Number(await votingContract.thresholdRequired());
  if (!count || threshold < 1 || threshold > count)
    throw new Error("Election trustees are not configured");
  const vkey = JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        "../circuits/build/VoteProofCombined/VoteProofCombined_vkey.json",
      ),
      "utf8",
    ),
  );
  const trustees = [];
  for (const trustee of signers) {
    const address = await trustee.getAddress();
    if (!(await votingContract.isTrustee(address))) continue;
    const approve = await createTrusteeApprover(
      votingContract,
      trustee,
      vkey,
      fetchBallotFromIPFS,
    );
    trustees.push({ address, request: approve });
  }
  if (trustees.length < threshold)
    throw new Error("Not enough local trustee signers are available");
  const { approvals, receipt } = await submitDirect({
    packet,
    votingContract,
    trustees,
    threshold,
  });
  console.log(
    `Direct ballot accepted: tx=${receipt.hash} gas=${receipt.gasUsed} approvals=${approvals.length}/${threshold}`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Direct submission failed:", error.message);
    process.exit(1);
  });
