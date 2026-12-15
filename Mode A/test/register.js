const fs = require("fs");
const path = require("path");
const { sampleScalar } = require("../../utils/randomScalar");
const hre = require("hardhat");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const { hashElectionId } = require("../utils/voteAcceptance");

const { getContract } = require("../configs/blockchain");

const { ethers } = hre;

const VOTER_DB_FILE = path.join(
  __dirname,
  "../data/voter_data_for_db_1000.json",
);

const ELECTION_META_FILE = path.join(
  __dirname,
  "../data/election_meta_500000.json",
);

const DKG_FOLDER = path.join(__dirname, "../data/dkgKeys");

const ELECTION_ID = "ELC2026";
const ELECTION_NAME = "Demo Election";
const ELECTION_DURATION = Number(process.env.CAMS_ELECTION_DURATION_SECONDS || 7 * 24 * 3600);
const THRESHOLD = 2;
const NUM_CANDIDATES = 2;

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function evalPolynomial(coeffs, x, n) {
  let result = 0n;
  const X = BigInt(x);

  for (let i = 0; i < coeffs.length; i++) {
    result = (result + coeffs[i] * X ** BigInt(i)) % n;
  }

  return result;
}

function loadElectionMeta() {
  const fileName = path.basename(VOTER_DB_FILE);

  if (fileName.includes("500000")) {
    if (!fs.existsSync(ELECTION_META_FILE)) {
      throw new Error(
        `Election meta file not found: ${ELECTION_META_FILE}. Please run prepare file first.`,
      );
    }

    const electionMeta = JSON.parse(
      fs.readFileSync(ELECTION_META_FILE, "utf8"),
    );

    if (!electionMeta.root) {
      throw new Error("Merkle root not found in election meta file.");
    }

    if (!electionMeta.voterCount || electionMeta.voterCount <= 0) {
      throw new Error("Invalid voter count in election meta file.");
    }

    return {
      root: BigInt(electionMeta.root),
      voterCount: electionMeta.voterCount,
    };
  }

  const voterData = JSON.parse(fs.readFileSync(VOTER_DB_FILE, "utf8"));

  if (!Array.isArray(voterData) || voterData.length < 2) {
    throw new Error("Invalid voter data.");
  }

  const rootEntry = voterData[0];

  if (!rootEntry || !rootEntry.root) {
    throw new Error("Merkle root not found. Please run prepare file first.");
  }

  const voters = voterData.slice(1);

  if (voters.length === 0) {
    throw new Error("No voters found.");
  }

  return {
    root: BigInt(rootEntry.root),
    voterCount: voters.length,
  };
}

async function main() {
  if (!Number.isSafeInteger(ELECTION_DURATION) || ELECTION_DURATION <= 0)
    throw new Error("CAMS_ELECTION_DURATION_SECONDS must be a positive integer");
  const { votingContract } = await getContract();
  const signers = await hre.ethers.getSigners();

  const { root, voterCount } = loadElectionMeta();

  const startDate = Number((await ethers.provider.getBlock("latest")).timestamp);
  const endDate = startDate + ELECTION_DURATION;
  const rootHex = ethers.zeroPadValue(ethers.toBeHex(root), 32);

  await (
    await votingContract.setElectionInfo(
      ELECTION_ID,
      ELECTION_NAME,
      startDate,
      endDate,
    )
  ).wait();

  for (let i = 1; i <= NUM_CANDIDATES; i++) {
    await (await votingContract.addCandidate(`Candidate ${i}`)).wait();
  }

  await (await votingContract.setMerkleRoot(rootHex)).wait();

  const aggregatorSigner = signers[1];
  await (await votingContract.setAggregator(aggregatorSigner.address)).wait();

  const babyjub = await buildBabyjub();
  const { F, Base8: G, subOrder: n } = babyjub;

  ensureDir(DKG_FOLDER);

  const trusteeConfigs = [
    { name: "Trustee_1", address: signers[2].address },
    { name: "Trustee_2", address: signers[3].address },
    { name: "Trustee_3", address: signers[4].address },
  ];

  const polynomials = trusteeConfigs.map((trustee) => ({
    ...trustee,
    coeffs: Array.from(
      { length: THRESHOLD },
      () => sampleScalar(n),
    ),
  }));

  const publicKeyPoint = polynomials.reduce(
    (acc, polynomial) =>
      babyjub.addPoint(acc, babyjub.mulPointEscalar(G, polynomial.coeffs[0])),
    [F.e(0n), F.e(1n)],
  );

  const publicKey = {
    x: F.toObject(publicKeyPoint[0]).toString(),
    y: F.toObject(publicKeyPoint[1]).toString(),
  };

  fs.writeFileSync(
    path.join(DKG_FOLDER, "public_key.json"),
    JSON.stringify(publicKey, null, 2),
  );

  const trusteeAddresses = [];

  for (let i = 0; i < trusteeConfigs.length; i++) {
    const id = BigInt(i + 1);

    const share = polynomials.reduce(
      (acc, polynomial) => (acc + evalPolynomial(polynomial.coeffs, id, n)) % n,
      0n,
    );

    const pkSharePoint = babyjub.mulPointEscalar(G, share);

    const keyData = {
      trustee: trusteeConfigs[i].name,
      address: trusteeConfigs[i].address,
      id: i + 1,
      share: share.toString(),
      pk_share: {
        x: F.toObject(pkSharePoint[0]).toString(),
        y: F.toObject(pkSharePoint[1]).toString(),
      },
    };

    fs.writeFileSync(
      path.join(DKG_FOLDER, `${trusteeConfigs[i].name}.json`),
      JSON.stringify(keyData, null, 2),
    );

    trusteeAddresses.push(trusteeConfigs[i].address);
  }

  await (await votingContract.registerTrustees(trusteeAddresses)).wait();
  for (const trustee of trusteeConfigs) {
    const data = JSON.parse(fs.readFileSync(path.join(DKG_FOLDER, `${trustee.name}.json`), "utf8"));
    if (!babyjub.inSubgroup([F.e(data.pk_share.x), F.e(data.pk_share.y)])) {
      throw new Error("Trustee key is not in the prime-order subgroup");
    }
    await (await votingContract.setTrusteePublicKey(
      trustee.address, data.pk_share.x, data.pk_share.y,
    )).wait();
  }

  const poseidon = await buildPoseidon();
  await (await votingContract.setElectionCryptoParams(
    hashElectionId(poseidon, ELECTION_ID), publicKey.x, publicKey.y,
  )).wait();
  await (await votingContract.startElection()).wait();

  console.log("Setup completed.");
  console.log(`Merkle root published for ${voterCount} voters.`);
  console.log(`Aggregator: ${aggregatorSigner.address}`);
  console.log(`Trustees registered: ${trusteeAddresses.length}`);
}

main().catch((error) => {
  console.error("Register failed:", error);
  process.exit(1);
});
