"use strict";

// The caller communicates with independent trustee endpoints. This function
// never accepts signing keys or bypasses a trustee's local ballot validation.
async function collectDirectApprovals({ packet, trustees, threshold }) {
  if (!Array.isArray(trustees) || !Number.isInteger(threshold) || threshold < 1 || threshold > trustees.length)
    throw new Error("Invalid approval threshold or trustee list");
  const ids = new Set();
  for (const trustee of trustees) {
    if (!trustee || typeof trustee.request !== "function" || typeof trustee.address !== "string")
      throw new Error("Each trustee must have an address and request function");
    const id = trustee.address.toLowerCase();
    if (ids.has(id)) throw new Error("Duplicate trustee endpoint");
    ids.add(id);
  }
  // For this basic local prototype wait for all endpoints. A production
  // transport needs its own deadlines, authentication and availability policy.
  const replies = await Promise.allSettled(trustees.map(t => t.request(packet)));
  const approved = replies.flatMap((reply, i) => reply.status === "fulfilled" && typeof reply.value === "string"
    ? [{ address: trustees[i].address, signature: reply.value }] : []);
  if (approved.length < threshold) throw new Error(`Insufficient trustee approvals: ${approved.length}/${threshold}`);
  return approved.slice(0, threshold);
}

async function submitDirect({ packet, votingContract, trustees, threshold }) {
  const approvals = await collectDirectApprovals({ packet, trustees, threshold });
  const { nullifier, hashCipherAll, cid } = packet.votePayload;
  const tx = await votingContract.submitVoteDirect(nullifier, hashCipherAll, cid, approvals.map(a => a.signature));
  const receipt = await tx.wait();
  if (Number(receipt.status) !== 1) throw new Error("Direct submission transaction failed");
  return { approvals, receipt };
}

module.exports = { collectDirectApprovals, submitDirect };
