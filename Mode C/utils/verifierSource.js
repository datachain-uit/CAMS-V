"use strict";

function verifierSource(source, circuitName, nPublic, circuitSource) {
  let result = source.replace(
    /contract Groth16Verifier/,
    `contract ${circuitName}Verifier`,
  );
  if (["PartialDecryption", "TallyValidity"].includes(circuitName)) {
    if (!Number.isInteger(nPublic) || nPublic < 1)
      throw new Error("Invalid public signal count");
    const adapter = `
    function boundPublicSignalCount() external pure returns (uint256) { return ${nPublic}; }

    function verifyBoundProof(
        uint256[2] calldata a, uint256[2][2] calldata b,
        uint256[2] calldata c, uint256[] calldata signals
    ) external view returns (bool) {
        if (signals.length != ${nPublic}) return false;
        uint256[${nPublic}] memory fixedSignals;
        for (uint256 i = 0; i < ${nPublic}; i++) fixedSignals[i] = signals[i];
        return this.verifyProof(a, b, c, fixedSignals);
    }
`;
    const end = result.lastIndexOf("}");
    if (end < 0) throw new Error("Missing verifier contract body");
    result = result.slice(0, end) + adapter + result.slice(end);
  }
  if (["TallyValidity", "VoteProofCombined"].includes(circuitName)) {
    const template =
      circuitName === "TallyValidity" ? "BatchTallyValidity" : "VotingCircuit";
    const instance = circuitSource?.match(
      new RegExp(
        `${template}\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*\\)`,
      ),
    );
    if (!instance)
      throw new Error(`Cannot read compiled selection rule for ${circuitName}`);
    let metadata = `
    function circuitSelections() external pure returns (uint256) { return ${instance[3]}; }
    function circuitCandidates() external pure returns (uint256) { return ${instance[2]}; }
`;
    if (circuitName === "TallyValidity")
      metadata += `
    function circuitThreshold() external pure returns (uint256) { return ${instance[1]}; }
`;
    const end = result.lastIndexOf("}");
    result = result.slice(0, end) + metadata + result.slice(end);
  }
  return result.replace(/[ \t]+$/gm, "");
}

module.exports = { verifierSource };
