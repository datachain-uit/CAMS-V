// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./TallyValidityVerifier.sol";

// Stateless verifier. Only E_Voting.revealResults can record an election result,
// after constructing the statement from the election's stored totals/partials.
contract TallyVerifierOnChain is TallyValidityVerifier {}
