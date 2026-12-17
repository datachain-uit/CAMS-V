const fs = require("fs");
const path = require("path");
const { performance } = require("perf_hooks");

const { keyGenRand } = require("../javascript/BabyJubPoint.js");
const MerkleTree = require("../javascript/merkle.js");

// ===== timing CSV (setup) =====
const DATA_DIR = path.resolve("data");
const CSV_PATH = path.join(DATA_DIR, "time_setup_prepare_registration.csv");
function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
function ensureCsv(fp, header) {
  if (!fs.existsSync(fp)) fs.writeFileSync(fp, header, "utf8");
}
function appendCsv(fp, row) {
  fs.appendFileSync(fp, row, "utf8");
}

async function main() {
  const run0 = performance.now();

  const MERKLE_DEPTH = 10;
  const TREE_SIZE = 1 << MERKLE_DEPTH;
  const N_VOTERS = 1000;

  const leaves = Array(TREE_SIZE).fill(0n);
  const voters = [];

  const kg0 = performance.now();
  for (let i = 0; i < N_VOTERS; i++) {
    const kp = keyGenRand();

    // leaf cần x,y để merkle.js hash mimc7([x,y])
    leaves[i] = { x: kp.Public_point.x, y: kp.Public_point.y };

    voters.push({
      index: i,
      pk: { x: kp.Public_point.x.toString(), y: kp.Public_point.y.toString() },
      pkCompressed: BigInt(kp.Public_key).toString(),

      sk: BigInt(kp.Secret_in_field).toString(),
    });
  }
  const kg1 = performance.now();

  const m0 = performance.now();
  const mt = new MerkleTree();
  mt.addLeaves(leaves, true);
  mt.makeTree();
  const root = mt.getMerkleRoot();
  const m1 = performance.now();

  const out = {
    merkleDepth: MERKLE_DEPTH,
    merkleRoot: root.toString(),
    voters,
  };

  const w0 = performance.now();
  fs.mkdirSync("data", { recursive: true });
  fs.writeFileSync("data/registration.json", JSON.stringify(out, null, 2));
  const w1 = performance.now();

  console.log("Saved data/registration.json");
  console.log("Merkle root =", out.merkleRoot);

  // write timing
  ensureDir(DATA_DIR);
  ensureCsv(
    CSV_PATH,
    "Run,KeyGen(ms),MerkleBuild(ms),WriteFile(ms),Total(ms),MerkleDepth,NumVoters\n",
  );
  const run1 = performance.now();
  appendCsv(
    CSV_PATH,
    `1,${(kg1 - kg0).toFixed(3)},${(m1 - m0).toFixed(3)},${(w1 - w0).toFixed(3)},${(run1 - run0).toFixed(3)},${MERKLE_DEPTH},${N_VOTERS}\n`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});