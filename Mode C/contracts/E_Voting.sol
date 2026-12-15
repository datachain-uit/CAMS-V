// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "./PartialDecryptionVerifier.sol";
import "./TallyVerifier.sol";
import "./VoteProofCombinedVerifier.sol";

contract E_Voting {
    address public admin;
    PartialDecryptionVerifier public immutable partialVerifier;
    VoteProofCombinedVerifier public immutable combinedVerifier;

    enum ElectionStatus {
        Inactive,
        Active,
        Ended
    }

    struct ElectionInfo {
        string electionId;
        string name;
        uint startDate;
        uint endDate;
        ElectionStatus status;
        bytes32 merkleRoot;
    }

    struct Candidate {
        uint id;
        string name;
        uint voteCount;
    }

    ElectionInfo public info;
    Candidate[] public candidates;
    bytes public epk;
    uint256 public electionHash;
    uint256 public epkX;
    uint256 public epkY;
    bool public electionConfigured;
    bool public cryptoParamsConfigured;
    uint256 public constant SNARK_SCALAR_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    event VoteApprovalVerified(bytes32 indexed nullifier, bytes32 indexed hashCipherAll, address[] signers);
    event VoteSubmittedDirect(bytes32 indexed nullifier, address indexed submitter);
    event ElectionCreated(string electionId, string name);
    event MerkleRootUpdated(bytes32 root);
    event CandidateAdded(uint id, string name);
    event EpkPublished(bytes epk);
    event ElectionCryptoParamsPublished(uint256 electionHash, uint256 epkX, uint256 epkY);
    event ElectionStarted();
    event VotePublished(
        bytes32 indexed nullifier,
        bytes32 indexed hashCipher,
        string cid
    );
    constructor(address partialAddress, address combinedAddress) {
        require(partialAddress != address(0) && combinedAddress != address(0), "Invalid verifier");
        partialVerifier = PartialDecryptionVerifier(partialAddress);
        combinedVerifier = VoteProofCombinedVerifier(combinedAddress);
        admin = msg.sender;
        tallyVerifier = new TallyVerifierOnChain();
    }

    modifier onlyAdmin() {
        require(msg.sender == admin, "Not authorized");
        _;
    }

    modifier onlyActiveElection() {
        require(info.status == ElectionStatus.Active, "Election not active");
        require(block.timestamp < info.endDate, "Voting deadline passed");
        _;
    }

    modifier onlyConfiguration() {
        require(info.status == ElectionStatus.Inactive, "Election configuration locked");
        _;
    }

    modifier onlyAggregator() {
        require(msg.sender == aggregator, "Not authorized (aggregator only)");
        _;
    }

    modifier onlyTrustee() {
        require(isTrustee[msg.sender], "Not trustee");
        _;
    }

    function toEthSignedMessageHash(
        bytes32 hash
    ) internal pure returns (bytes32) {
        return
            keccak256(
                abi.encodePacked("\x19Ethereum Signed Message:\n32", hash)
            );
    }

    function recoverSigner(
        bytes32 ethSignedMessageHash,
        bytes memory signature
    ) internal pure returns (address) {
        require(signature.length == 65, "invalid signature length");

        bytes32 r;
        bytes32 s;
        uint8 v;

        assembly {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }

        if (v < 27) {
            v += 27;
        }

        require(v == 27 || v == 28, "invalid v");

        require(
            uint256(s) <=
                0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0,
            "invalid signature s"
        );

        address signer = ecrecover(ethSignedMessageHash, v, r, s);
        require(signer != address(0), "invalid signature");

        return signer;
    }

    function setElectionInfo(
        string memory _id,
        string memory _name,
        uint _start,
        uint _end
    ) public onlyAdmin onlyConfiguration {
        require(!electionConfigured, "Election already configured");
        require(bytes(_id).length > 0 && _end > _start, "Invalid election info");
        electionConfigured = true;
        info = ElectionInfo(
            _id,
            _name,
            _start,
            _end,
            ElectionStatus.Inactive,
            0x0
        );
        emit ElectionCreated(_id, _name);
    }

    event ElectionEnded();

    function startElection() external onlyAdmin onlyConfiguration {
        require(electionConfigured && cryptoParamsConfigured, "Election not configured");
        require(block.timestamp < info.endDate, "Voting deadline passed");
        require(info.merkleRoot != bytes32(0), "Merkle root not configured");
        require(candidates.length > 0, "No candidates");
        require(trusteeCount > 0, "Trustees not initialized");
        require(trusteeKeysConfigured == trusteeCount, "Trustee keys not configured");
        require(partialVerifier.boundPublicSignalCount() == 4 + 4 * candidates.length, "Partial circuit dimensions");
        require(tallyVerifier.boundPublicSignalCount() == 3 + 3*candidates.length + 2*candidates.length*thresholdRequired + thresholdRequired, "Tally circuit dimensions");
        require(combinedVerifier.circuitSelections() == selectionsPerBallot() &&
            combinedVerifier.circuitCandidates() == candidates.length, "Vote/tally rule mismatch");
        require(tallyVerifier.circuitThreshold() == thresholdRequired, "Tally threshold mismatch");
        info.status = ElectionStatus.Active;
        emit ElectionStarted();
    }

    function setElectionCryptoParams(
        uint256 _electionHash,
        uint256 _epkX,
        uint256 _epkY
    ) external onlyAdmin onlyConfiguration {
        require(_electionHash > 0 && _electionHash < SNARK_SCALAR_FIELD, "Invalid election hash");
        electionHash = _electionHash;
        _setEpk(_epkX, _epkY);
        cryptoParamsConfigured = true;
        emit ElectionCryptoParamsPublished(_electionHash, _epkX, _epkY);
    }

    function _setEpk(uint256 _epkX, uint256 _epkY) internal {
        require(_epkX < SNARK_SCALAR_FIELD && _epkY < SNARK_SCALAR_FIELD, "Invalid public key");
        require(_epkX != 0 || _epkY != 1, "Identity public key");
        epkX = _epkX;
        epkY = _epkY;
        epk = abi.encode(_epkX, _epkY);
        emit EpkPublished(epk);
    }

    function endElection() external {
        require(info.status == ElectionStatus.Active, "Not active");
        require(block.timestamp >= info.endDate, "Voting deadline not reached");
        info.status = ElectionStatus.Ended;
        emit ElectionEnded();
    }

    function setMerkleRoot(bytes32 _root) external onlyAdmin onlyConfiguration {
        require(uint256(_root) > 0 && uint256(_root) < SNARK_SCALAR_FIELD, "Invalid Merkle root");
        info.merkleRoot = _root;
        emit MerkleRootUpdated(_root);
    }

    function addCandidate(string memory _name) public onlyAdmin onlyConfiguration {
        candidates.push(Candidate(candidates.length + 1, _name, 0));
        emit CandidateAdded(candidates.length, _name);
    }

    function publishEpk(bytes calldata _epk) external onlyAdmin onlyConfiguration {
        require(_epk.length == 64, "Expected ABI encoded public key");
        (uint256 x, uint256 y) = abi.decode(_epk, (uint256, uint256));
        _setEpk(x, y);
    }

    function getCandidateCount() public view returns (uint) {
        return candidates.length;
    }

    mapping(bytes32 => bool) public isNullifierUsed;

    function verifyVoteProofCombined(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[6] calldata pubSignals
    ) public view returns (bool) {
        return cryptoParamsConfigured &&
            bytes32(pubSignals[2]) == info.merkleRoot &&
            pubSignals[3] == electionHash &&
            pubSignals[4] == epkX && pubSignals[5] == epkY &&
            combinedVerifier.verifyProof(pA, pB, pC, pubSignals);
    }

    function getVoteApprovalDigest(
        bytes32 _nullifier,
        bytes32 _hashCipherAll,
        string calldata _cid
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    info.electionId,
                    info.merkleRoot,
                    electionHash,
                    epkX,
                    epkY,
                    _nullifier,
                    _hashCipherAll,
                    keccak256(bytes(_cid)),
                    block.chainid,
                    address(this)
                )
            );
    }

    function submitVoteWithTrusteeSignatures(
        bytes32 _nullifier,
        bytes32 _hashCipherAll,
        string calldata _cid,
        bytes[] calldata signatures
    ) external onlyActiveElection onlyAdmin {
        _acceptApprovedVote(_nullifier, _hashCipherAll, _cid, signatures);
    }

    function submitVoteDirect(
        bytes32 _nullifier,
        bytes32 _hashCipherAll,
        string calldata _cid,
        bytes[] calldata signatures
    ) external onlyActiveElection {
        _acceptApprovedVote(_nullifier, _hashCipherAll, _cid, signatures);
        emit VoteSubmittedDirect(_nullifier, msg.sender);
    }

    function _acceptApprovedVote(
        bytes32 _nullifier,
        bytes32 _hashCipherAll,
        string calldata _cid,
        bytes[] calldata signatures
    ) internal {
        require(!isNullifierUsed[_nullifier], "Double vote detected");
        require(
            trusteeCount > 0 && thresholdRequired > 0,
            "Trustees not initialized"
        );
        require(
            signatures.length >= thresholdRequired,
            "Not enough signatures"
        );

        bytes32 rawDigest = getVoteApprovalDigest(
            _nullifier,
            _hashCipherAll,
            _cid
        );
        bytes32 ethSignedDigest = toEthSignedMessageHash(rawDigest);

        address[] memory signers = new address[](signatures.length);

        for (uint256 i = 0; i < signatures.length; i++) {
            address signer = recoverSigner(ethSignedDigest, signatures[i]);
            require(isTrustee[signer], "Signer not trustee");

            for (uint256 j = 0; j < i; j++) {
                require(signers[j] != signer, "Duplicate trustee signatures");
            }

            signers[i] = signer;
        }

        require(acceptedVoteCount < type(uint32).max, "Vote capacity reached");
        acceptedVoteCount++;
        isNullifierUsed[_nullifier] = true;

        emit VoteApprovalVerified(_nullifier, _hashCipherAll, signers);
        emit VotePublished(_nullifier, _hashCipherAll, _cid);
    }


    uint256 public constant SUBGROUP_ORDER =
        2736030358979909402780800718157159386076813972158567259200215660948447373041;
    TallyVerifierOnChain public immutable tallyVerifier;
    uint256 public acceptedVoteCount;
    uint256 public thresholdCount;
    uint256 public thresholdRequired;
    uint256 public trusteeCount;
    uint256 public trusteeKeysConfigured;
    bool public trusteesConfigured;
    bool public totalsPublished;
    bool public resultRevealed;
    bytes32 public hashAllOnChain;
    address public aggregator;
    mapping(address => bool) public isTrustee;
    address[] public registeredTrustees;
    mapping(address => uint256) public trusteeID;
    struct Point { uint256 x; uint256 y; }
    mapping(address => Point) public trusteePublicKeys;
    mapping(address => bool) public trusteeKeyConfigured;
    mapping(address => bool) public hasPublished;
    mapping(address => mapping(uint256 => Point)) public partialDecryptions;
    Point[] public c1Totals;
    Point[] public c2Totals;

    event TrusteeRegistered(address indexed trustee);
    event TrusteePublicKeyPublished(address indexed trustee, uint256 x, uint256 y);
    event PartialDecryptionSubmitted(address indexed trustee, uint256[2][] D_points);
    event AllTrusteesAgreed();
    event CipherTotalPublished(uint256 indexed candidateId, uint256[2] C1_total, uint256[2] C2_total);
    event HashAllOnChainPublished(bytes32 hashAllOnChain);
    event ResultRevealed(uint256 indexed candidateId, uint256 voteCount);
    event AllResultsRevealed(uint256[] counts);

    modifier onlyEnded() {
        require(info.status == ElectionStatus.Ended, "Election not ended");
        _;
    }

    function registerTrustees(address[] calldata trustees, uint256 threshold) external onlyAdmin onlyConfiguration {
        require(!trusteesConfigured, "Already initialized");
        require(trustees.length > 0, "Empty trustee list");
        require(threshold > 0 && threshold <= trustees.length, "Invalid threshold");
        trusteesConfigured = true;
        trusteeCount = trustees.length;
        thresholdRequired = threshold;
        for (uint256 i = 0; i < trustees.length; i++) {
            address trustee = trustees[i];
            require(trustee != address(0), "Invalid trustee");
            require(!isTrustee[trustee], "Duplicate trustee");
            isTrustee[trustee] = true;
            trusteeID[trustee] = i + 1;
            registeredTrustees.push(trustee);
            emit TrusteeRegistered(trustee);
        }
    }

    function setTrusteePublicKey(address trustee, uint256 x, uint256 y) external onlyAdmin onlyConfiguration {
        require(isTrustee[trustee], "Not trustee");
        _checkPoint(x, y);
        require(x != 0 || y != 1, "Identity trustee key");
        if (!trusteeKeyConfigured[trustee]) {
            trusteeKeyConfigured[trustee] = true;
            trusteeKeysConfigured++;
        }
        trusteePublicKeys[trustee] = Point(x, y);
        emit TrusteePublicKeyPublished(trustee, x, y);
    }

    function setAggregator(address account) external onlyAdmin onlyConfiguration {
        require(account != address(0), "Invalid aggregator");
        aggregator = account;
    }

    function publishHashAllOnChain(bytes32 hash) external onlyAdmin onlyEnded {
        require(hashAllOnChain == bytes32(0), "Already published");
        hashAllOnChain = hash;
        emit HashAllOnChainPublished(hash);
    }

    function _checkPoint(uint256 x, uint256 y) internal pure {
        uint256 p = SNARK_SCALAR_FIELD;
        require(x < p && y < p, "Noncanonical point");
        uint256 xx = mulmod(x, x, p);
        uint256 yy = mulmod(y, y, p);
        require(addmod(mulmod(168700, xx, p), yy, p) ==
            addmod(1, mulmod(168696, mulmod(xx, yy, p), p), p), "Point not on curve");
    }

    // Totals are supplied by the configured aggregator; this freezes their
    // meaning for every subsequent proof. Aggregation itself remains trusted.
    function publishAllCipherTotals(uint256[2][] calldata C1, uint256[2][] calldata C2)
        external onlyAggregator onlyEnded
    {
        require(!totalsPublished, "Totals already published");
        require(C1.length == candidates.length && C2.length == candidates.length, "Length mismatch");
        totalsPublished = true;
        for (uint256 j = 0; j < candidates.length; j++) {
            _checkPoint(C1[j][0], C1[j][1]);
            _checkPoint(C2[j][0], C2[j][1]);
            c1Totals.push(Point(C1[j][0], C1[j][1]));
            c2Totals.push(Point(C2[j][0], C2[j][1]));
            emit CipherTotalPublished(j + 1, C1[j], C2[j]);
        }
    }

    function decryptionContext() public view returns (uint256) {
        return uint256(keccak256(abi.encode(
            "CAMS-V:R3", block.chainid, address(this), electionHash
        ))) % SNARK_SCALAR_FIELD;
    }

    function submitPartialDecryption(
        uint256[2] calldata a, uint256[2][2] calldata b, uint256[2] calldata c,
        uint256 binding, uint256[2][] calldata D
    ) external onlyTrustee onlyEnded {
        require(totalsPublished, "Totals not published");
        require(!resultRevealed, "Results already revealed");
        require(!hasPublished[msg.sender], "Already published");
        uint256 n = candidates.length;
        require(D.length == n, "Length mismatch");
        uint256[] memory signals = new uint256[](4 + 4 * n);
        signals[0] = binding;
        signals[1] = decryptionContext();
        signals[2] = trusteePublicKeys[msg.sender].x;
        signals[3] = trusteePublicKeys[msg.sender].y;
        for (uint256 j = 0; j < n; j++) {
            signals[4 + j] = c1Totals[j].x;
            signals[4 + n + j] = c1Totals[j].y;
            signals[4 + 2*n + j] = D[j][0];
            signals[4 + 3*n + j] = D[j][1];
        }
        // Four arrays of n plus PK/domain/output = 4 + 4*n.
        require(partialVerifier.verifyBoundProof(a, b, c, signals), "Invalid partial proof");
        hasPublished[msg.sender] = true;
        for (uint256 j = 0; j < n; j++) partialDecryptions[msg.sender][j] = Point(D[j][0], D[j][1]);
        thresholdCount++;
        emit PartialDecryptionSubmitted(msg.sender, D);
        if (thresholdCount >= thresholdRequired) emit AllTrusteesAgreed();
    }

    function _inverse(uint256 value) internal view returns (uint256 result) {
        bytes memory input = abi.encode(uint256(32), uint256(32), uint256(32),
            value, SUBGROUP_ORDER - 2, SUBGROUP_ORDER);
        (bool ok, bytes memory output) = address(5).staticcall(input);
        require(ok && output.length == 32, "Inverse failed");
        result = abi.decode(output, (uint256));
    }

    function lagrangeWeights(address[] calldata trustees) public view returns (uint256[] memory w) {
        uint256 t = thresholdRequired;
        require(t > 0 && trustees.length == t, "Wrong trustee count");
        uint256[] memory ids = new uint256[](t);
        for (uint256 i = 0; i < t; i++) {
            ids[i] = trusteeID[trustees[i]];
            require(ids[i] > 0, "Not trustee");
            for (uint256 j = 0; j < i; j++) require(ids[i] != ids[j], "Duplicate trustees");
        }
        uint256 q = SUBGROUP_ORDER;
        w = new uint256[](t);
        for (uint256 i = 0; i < t; i++) {
            uint256 numerator = 1;
            uint256 denominator = 1;
            for (uint256 j = 0; j < t; j++) if (j != i) {
                numerator = mulmod(numerator, q - ids[j], q);
                denominator = mulmod(denominator, addmod(ids[i], q - ids[j], q), q);
            }
            w[i] = mulmod(numerator, _inverse(denominator), q);
        }
    }

    function selectionsPerBallot() public view returns (uint256) {
        return tallyVerifier.circuitSelections();
    }

    function decryptionThreshold() public view returns (uint256) {
        return thresholdRequired;
    }

    function _tallySignals(uint256[] calldata counts, address[] calldata trustees, uint256 binding)
        internal view returns (uint256[] memory signals)
    {
        uint256 n = candidates.length;
        uint256 t = thresholdRequired;
        require(counts.length == n, "Length mismatch");
        uint256[] memory weights = lagrangeWeights(trustees);
        for (uint256 i = 0; i < t; i++) require(hasPublished[trustees[i]], "Missing trustee partial");
        signals = new uint256[](3 + 3*n + 2*n*t + t);
        signals[0] = binding;
        signals[1] = decryptionContext();
        signals[2] = acceptedVoteCount;
        uint256 countSum;
        for (uint256 j = 0; j < n; j++) {
            require(counts[j] <= acceptedVoteCount, "Count exceeds ballots");
            countSum += counts[j];
            signals[3 + j] = c2Totals[j].x;
            signals[3 + n + j] = c2Totals[j].y;
            for (uint256 i = 0; i < t; i++) {
                signals[3 + 2*n + j*t + i] = partialDecryptions[trustees[i]][j].x;
                signals[3 + 2*n + n*t + j*t + i] = partialDecryptions[trustees[i]][j].y;
            }
            signals[3 + 2*n + 2*n*t + t + j] = counts[j];
        }
        for (uint256 i = 0; i < t; i++) signals[3 + 2*n + 2*n*t + i] = weights[i];
        require(countSum == acceptedVoteCount * selectionsPerBallot(), "Count sum mismatch");
    }

    function revealResults(
        uint256[] calldata counts, address[] calldata trustees,
        uint256[2] calldata a, uint256[2][2] calldata b, uint256[2] calldata c,
        uint256 binding
    ) external onlyAdmin onlyEnded {
        require(!resultRevealed, "Results already revealed");
        require(totalsPublished && thresholdCount >= thresholdRequired, "Not enough partial decryptions");
        uint256[] memory signals = _tallySignals(counts, trustees, binding);
        require(tallyVerifier.verifyBoundProof(a, b, c, signals), "Invalid tally proof");
        resultRevealed = true;
        for (uint256 j = 0; j < counts.length; j++) {
            candidates[j].voteCount = counts[j];
            emit ResultRevealed(j + 1, counts[j]);
        }
        emit AllResultsRevealed(counts);
    }
}
