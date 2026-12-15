const { performance } = require("node:perf_hooks");

function createVoteSubmitter(votingContract, method = "submitVoteWithTrusteeSignatures") {
  if (!["submitVoteWithTrusteeSignatures", "submitVoteDirect"].includes(method))
    throw new Error("Unknown submission method");
  const seen = new Set();

  return async function submitVoteWithThreshold(packet, signatures, timings = {}) {
    const key = `${packet.votePayload.nullifier}`;
    if (seen.has(key)) {
      return { code: 2, gasUsed: 0n };
    }

    timings.submitStartedAt = performance.now();
    try {
      const tx = await votingContract[method](
        packet.votePayload.nullifier,
        packet.votePayload.hashCipherAll,
        packet.votePayload.cid,
        signatures,
      );

      timings.txHash = tx.hash;
      timings.submittedSignatures = signatures.length;
      timings.calldataBytes = typeof tx.data === "string" ? (tx.data.length - 2) / 2 : null;
      const receipt = await tx.wait();
      seen.add(key);

      return {
        code: 0,
        gasUsed: receipt.gasUsed ?? 0n,
        txHash: tx.hash,
        blockNumber: receipt.blockNumber,
        submittedSignatures: timings.submittedSignatures,
        calldataBytes: timings.calldataBytes,
      };
    } finally {
      timings.submitFinishedAt = performance.now();
    }
  };
}

module.exports = { createVoteSubmitter };
