// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./BJJ.sol";
import "./verifier0.sol";
import "./verifier.sol";

// VoteContainer.sol with one change: the batch verifier is created once, at
// deployment, instead of in every castVote call.
contract VoteContainerOnce {

    Verifier private immutable batchVerifier = new Verifier();

    uint256[2] public R;
    uint256[2] public C;

    uint256[4] votingPublicKey;
    uint256 public key; // temp
    uint256 public merkleRoot;

    address public admin;

    mapping(address => bool) eligibleBulletinBoards;
    mapping(address => uint256) public decryptorPublicKey; // compressed
    uint8 numDecryptors;

    enum VotingPhases {
        Registration,
        CastingVotes,
        Decryption,
        Finished
    }
    VotingPhases currentPhase;

    event ElectionEnded(uint256 result);
    event NewElectionPhase(VotingPhases phase);

    constructor() {
        admin = msg.sender;

        votingPublicKey = [uint256(0), uint256(1), uint256(0), uint256(1)];
        R = [uint256(0), uint256(1)];
        C = [uint256(0), uint256(1)];

        currentPhase = VotingPhases.Registration;
    }

    modifier onlyAdmin() {
        require(msg.sender == admin, "Only voting admin may call this function.");
        _;
    }

    modifier onlyEligibleBulletinBoards() {
        require(eligibleBulletinBoards[msg.sender], "User is not an eligible BulletinBoard");
        _;
    }

    modifier onlyEligibleDecryptors() {
        require(decryptorPublicKey[msg.sender] != 0, "Not an eligible decryptor.");
        _;

        decryptorPublicKey[msg.sender] = 0;
    }

    modifier duringRegistration() {
        require(currentPhase == VotingPhases.Registration, "Registration phase is over.");
        _;
    }

    modifier duringVoteCasting() {
        require(currentPhase == VotingPhases.CastingVotes, "Not in vote casting phase.");
        _;
    }

    modifier duringDecryption() {
        require(currentPhase == VotingPhases.Decryption, "Not in decryption period.");
        _;
    }

    modifier whenDecrpytionFinished() {
        require(currentPhase == VotingPhases.Finished, "Decryption is not finished yet.");
        _;
    }

    function addMerkleRoot(uint256 _merkleRoot) external onlyAdmin duringRegistration {
        merkleRoot = _merkleRoot;
    }

    function addDecryptorPublicKey(address decryptorAddress, uint256 _decryptorPublicKey)
        external
        onlyAdmin
        duringRegistration
    {

        require(decryptorPublicKey[decryptorAddress] == 0, "Decryptor already added");

        decryptorPublicKey[decryptorAddress] = _decryptorPublicKey;
        votingPublicKey = BJJ.exAdd(votingPublicKey, BJJ.exDecompress(_decryptorPublicKey));
        numDecryptors++;
    }

    function addEligibleBulletinBoards(address bulletinBoardsAddress)
        external
        onlyAdmin
        duringRegistration
    {
        require(!eligibleBulletinBoards[bulletinBoardsAddress], "Dont allow add one address twice");
        eligibleBulletinBoards[bulletinBoardsAddress] = true;
    }

    function endRegistration() external onlyAdmin duringRegistration returns (uint256) {
        currentPhase = VotingPhases.CastingVotes;
        emit NewElectionPhase(VotingPhases.CastingVotes);

        key = BJJ.exCompress(votingPublicKey);
        return key;
    }

    function endVoteCasting() external onlyAdmin duringVoteCasting {
        currentPhase = VotingPhases.Decryption;
        emit NewElectionPhase(VotingPhases.Decryption);
    }

    function castVote(
        uint256[2] memory a,
        uint256[2][2] memory b,
        uint256[2] memory c,
        uint256 prevRoot,
        uint256[2] memory prevVoteR,
        uint256[2] memory prevVoteC,
        uint256 nextRoot,
        uint256[2] memory newVoteR,
        uint256[2] memory newVoteC
    ) external onlyEligibleBulletinBoards duringVoteCasting {
        require(R[0] == prevVoteR[0] && R[1] == prevVoteR[1], "Previous R isn't equal");
        require(C[0] == prevVoteC[0] && C[1] == prevVoteC[1], "Previous C isn't equal");
        require(merkleRoot == prevRoot, "Previous merkle root isn't equal");

        uint256[2] memory vKey = BJJ.toAffine(votingPublicKey);

        uint256[13] memory input = [
            prevRoot,
            prevVoteR[0],
            prevVoteR[1],
            prevVoteC[0],
            prevVoteC[1],
            nextRoot,
            newVoteR[0],
            newVoteR[1],
            newVoteC[0],
            newVoteC[1],
            vKey[0],
            vKey[1],
            uint256(1)
        ];

        Verifier.Proof memory proof;
        proof.a.X = a[0];
        proof.a.Y = a[1];

        proof.b.X[0] = b[0][0];
        proof.b.X[1] = b[0][1];
        proof.b.Y[0] = b[1][0];
        proof.b.Y[1] = b[1][1];

        proof.c.X = c[0];
        proof.c.Y = c[1];

        require(batchVerifier.verifyTx(proof, input), "Proof is not valid!");

        R = newVoteR;
        C = newVoteC;
        merkleRoot = nextRoot;
    }

    function voteDecrypt(
        uint256[2] memory a,
        uint256[2][2] memory b,
        uint256[2] memory c,
        uint256 sRComressed
    ) external onlyEligibleDecryptors duringDecryption {
        uint256[2] memory sG = BJJ.afDecompress(decryptorPublicKey[msg.sender]);
        uint256[2] memory sR = BJJ.afDecompress(sRComressed);

        uint256[7] memory input = [sG[0], sG[1], R[0], R[1], sR[0], sR[1], uint256(1)];

        Verifier_0.Proof memory proof;
        proof.a.X = a[0];
        proof.a.Y = a[1];

        proof.b.X[0] = b[0][0];
        proof.b.X[1] = b[0][1];
        proof.b.Y[0] = b[1][0];
        proof.b.Y[1] = b[1][1];

        proof.c.X = c[0];
        proof.c.Y = c[1];

        Verifier_0 verifyDec = new Verifier_0();
        require(verifyDec.verifyTx(proof, input), "Not a valid decryption");

        C = BJJ.afSub(C, sR);

        numDecryptors--;
        if (numDecryptors == 0) {
            currentPhase = VotingPhases.Finished;
            emit NewElectionPhase(VotingPhases.Finished);
        }
    }

    function revealVotingResult(uint256 votingResult)
        external
        onlyAdmin
        whenDecrpytionFinished
    {
        require(BJJ.cmMul(BJJ.cmG(), votingResult) == BJJ.afCompress(C), "Invalid voting result");

        emit ElectionEnded(votingResult);

        // still compiles (warning only)
        selfdestruct(payable(address(0)));
    }
}
