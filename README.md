# CAMS-V: Context-Aware Multi-Strategy Verification Framework for Blockchain-Based E-Voting

CAMS-V is a blockchain-based e-voting prototype that supports multiple ballot verification strategies within a unified election workflow.

CAMS-V project code is available under the [MIT License](LICENSE). Third-party
baseline implementations have separate rights and are described in
[Baseline/README.md](Baseline/README.md).

The repository contains three verification modes:

- **Mode A**: off-chain authority verification
- **Mode B**: on-chain zk-SNARK-based proof verification
- **Mode C**: trustee-assisted threshold verification

Each mode follows the same general election pipeline, including voter registration, ballot submission, ciphertext storage, aggregation, partial decryption, and final tally verification. The main difference among the modes lies in how ballot validity is verified before the ballot commitment is accepted on-chain.

---

# Features

- Blockchain-based e-voting prototype built on an Ethereum local network with Hardhat
- Voter registration using Merkle tree commitments
- Zero-knowledge proof generation and verification for ballot validity
- Off-chain ciphertext storage through IPFS with on-chain integrity anchoring
- Off-chain aggregation of encrypted ballots
- Threshold-based partial decryption and tally verification workflow
- Three ballot verification modes for context-aware comparison
- Smart contracts for voting, proof verification, trustee approval, partial decryption, and tally verification
- Test scripts for registration, voting, aggregation, partial decryption, and tallying

---

# Verification Modes

## Mode A: Off-chain Authority Verification

Mode A follows an off-chain verification workflow. The Certificate Authority verifies ballot validity off-chain, uploads the ciphertext to IPFS, and submits only the accepted ballot commitment to the smart contract.

This mode reduces on-chain cost, but the ballot acceptance decision depends more heavily on the Certificate Authority.

## Mode B: On-chain zk-SNARK Proof Verification

Mode B moves ballot proof verification to the smart contract. The smart contract verifies the zk-SNARK proof before accepting the ballot commitment.

This mode provides stronger public verifiability, but it increases gas cost because proof verification is executed on-chain.

## Mode C: Trustee-assisted Threshold Verification

Mode C uses a group of trustees to verify ballots off-chain. A ballot is accepted only when the smart contract receives enough valid trustee approval signatures according to the configured threshold.

This mode reduces dependence on a single authority and provides better trust distribution, but it requires trustee coordination and threshold configuration.

---

# Project Structure

```text
CAMS-V/
├── Mode A/                     # Off-chain authority verification workflow
├── Mode B/                     # On-chain zk-SNARK proof verification workflow
├── Mode C/                     # Trustee-assisted threshold verification workflow
├── LocalNode/                  # Local Amsterdam (or Osaka) node launcher
├── Sepolia/                    # Sepolia experiment runner
├── Baseline/                   # Baseline implementations and runner
├── utils/                      # Shared experiment utilities
├── run_experiments.js          # Root runner for E1, E2 and E3
└── README.md                   # Project overview and execution guide
```

Each mode folder follows a similar internal structure:

```text
Mode X/
├── artifacts/                  # Hardhat build artifacts
├── cache/                      # Hardhat cache files
├── circuits/                   # Circom circuits, inputs, and build outputs
├── configs/                    # Blockchain configuration and contract access helpers
├── contracts/                  # Solidity smart contracts
├── data/                       # Generated data, keys, votes, and intermediate outputs
├── scripts/                    # Setup and automation scripts
├── test/                       # Execution and evaluation scripts
├── utils/                      # Helper utilities
├── hardhat.config.js           # Hardhat configuration
├── package.json                # Project metadata and npm scripts
├── package-lock.json
└── README.md                   # Optional mode-specific notes
```

---

# Installation

Clone the repository:

```bash
git clone https://github.com/datachain-uit/CAMS-V
cd CAMS-V
```

Install Node.js, npm and the [Circom compiler](https://docs.circom.io/getting-started/installation/).
The project was tested with Circom 2.1.6. From the CAMS-V root, install the
dependencies for the modes you need and the local experiment launcher:

```bash
cd "Mode A" && npm ci && cd ..
cd "Mode B" && npm ci && cd ..
cd "Mode C" && npm ci && cd ..
cd LocalNode && npm ci && cd ..
```

The E1–E4 runners require the shared Powers of Tau file at
`Mode B/circuits/powersOfTau28_hez_final_17.ptau`. Restore it from the files
in this repository before running:

```bash
sha256sum -c reproduction/SHA256SUMS
cat reproduction/artifacts/ptau17.part* > "Mode B/circuits/powersOfTau28_hez_final_17.ptau"
sha256sum -c reproduction/PTAU17.sha256
```

Generated voter data is not included in Git. Prepare it as described below.

---

# IPFS Setup

CAMS-V stores encrypted ballots off-chain using IPFS. You must start a local IPFS node before running the voting workflow.

## Install IPFS

Download and install IPFS Kubo:

```bash
wget https://dist.ipfs.tech/kubo/v0.29.0/kubo_v0.29.0_linux-amd64.tar.gz
```

Extract the package:

```bash
tar -xvzf kubo_v0.29.0_linux-amd64.tar.gz
```

Enter the extracted directory:

```bash
cd kubo
```

Install IPFS:

```bash
sudo bash install.sh
```

Verify installation:

```bash
ipfs --version
```

---

## Initialize IPFS Repository

Run this command once to initialize the IPFS repository:

```bash
ipfs init
```

---

## Start the IPFS Daemon

Start the local IPFS node:

```bash
ipfs daemon
```

Keep the daemon running while executing the voting workflow.

---

# Run a Single Mode

This example runs Mode A with 1,000 voters, two candidates and one selection.
Start IPFS, then open a local node in a separate terminal:

```bash
cd "Mode A"
npx hardhat node
```

From another terminal, enter the same mode folder and prepare the voter data:

```bash
cd "Mode A"
node scripts/prepare.js 1000 2 1
node scripts/gen_voter.js
node scripts/prepare_voters.js
```

Then run the full local workflow with one warm-up and three measured ballots:

```bash
PTAU="../Mode B/circuits/powersOfTau28_hez_final_17.ptau" \
CAMS_LOCAL_ADVANCE_TIME=1 CAMS_WARMUP_BALLOTS=1 CAMS_MEASURED_BALLOTS=3 \
node scripts/run_all.js
```

`CAMS_LOCAL_ADVANCE_TIME=1` advances the local Hardhat clock to the election
deadline for tallying. Do not use it on a public network. Reuse existing voter
files when available. For Mode B, use the same preparation arguments. For
Mode C, use `node scripts/prepare.js 1000 2 1 3 2` for a 2-of-3 threshold.
The preparation script updates mode source files, so review changes before
committing. Generated credentials are test data and must not be shared.

---

# Collected Experiment Results

Sanitized results for E1 through E5 are tracked in Git under `data/results/E1`
through `data/results/E5` (heavy runtime workspaces and caches such as
`data/batches/` and `data/circuit-cache/` remain excluded). Each batch has its
own folder containing `batch.json`, summary CSVs, per-run `run.json` manifests,
and per-ballot `ballots.csv` measurements. Start with
[`data/results/INDEX.csv`](data/results/INDEX.csv) to locate a batch and its
associated commit/tag.

E1, E2, E4 and E5 record per-ballot gas and OAL statistics, including mean,
median and P95. E3 records validation outcomes. Circuit setup results marked as
reused refer to the original build, not a new setup measurement.

---

# Experiments

Run the following commands from the CAMS-V root:

| Experiment | Command | Description |
| ---------- | ------- | ----------- |
| E1 | `node LocalNode/experiment.js --hardfork amsterdam --e1` | Compare the three modes across election configurations |
| E2 | `node LocalNode/experiment.js --hardfork amsterdam --e2` | Evaluate Mode C threshold configurations |
| E3 | `node LocalNode/experiment.js --hardfork amsterdam --e3-all` | Run all validation cases and 20 direct submissions in Mode C |
| E4 | `node Sepolia/sepolia.js --sessions 5 --ballots 20` | Evaluate the three modes on Sepolia |
| E5 | `node LocalNode/experiment.js --hardfork amsterdam --baseline --sessions 5 --ballots 100 --registered 1000` | Compare baseline implementations, including two Emami variants |

E1 and E2 default to five sessions with one warm-up and 100 measured ballots
per run. Matching circuits are reused from `data/circuit-cache/`. Commit the
source before final runs. Use `--allow-dirty` only for development runs.

E1–E4 need voter data prepared separately for each mode and voter count. For
the full E1, prepare the 1,000, 10,000 and 100,000 voter fixtures.

The local launcher starts its own node, so port 8545 must be free. E1–E4
require IPFS with reproviding turned off, as described in
[LocalNode](LocalNode/README.md). E4 also requires Sepolia configuration and
test ETH. E5 requires the baseline proof artifacts and Docker for Emami.

The commands use the Amsterdam gas rules. Results under the tag
`v1-experiments` were measured with `--hardfork osaka`.

## Quick Verification (Smoke Test)

To verify the full local reproduction pipeline end-to-end without waiting for a
multi-hour benchmark, run the steps below from the CAMS-V root (after installing
dependencies, restoring `powersOfTau28_hez_final_17.ptau`, and starting
`ipfs daemon` in another terminal):

1. Generate the 1,000-voter fixtures for Modes A, B and C (used by E1 `BASE`, E2, E3 and E4):

```bash
(cd "Mode A" && node scripts/prepare.js 1000 2 1 && node scripts/gen_voter.js)
(cd "Mode B" && node scripts/prepare.js 1000 2 1 && node scripts/gen_voter.js)
(cd "Mode C" && node scripts/prepare.js 1000 2 1 3 2 && node scripts/gen_voter.js)
```

2. Restore tracked mode files modified by `prepare.js` so the Git tree stays clean
   (the generated `Mode */data/voter_*.json` fixtures are gitignored and preserved):

```bash
git checkout -- "Mode A" "Mode B" "Mode C"
```

3. Run short smoke checks (ensure port 8545 is free):

```bash
# Short E1 check (BASE scenario, 1 session, 3 measured ballots per mode)
node LocalNode/experiment.js --hardfork amsterdam --e1 --scenario BASE --sessions 1 --ballots 3

# Short E5 baseline check (after restoring baseline proof artifacts; see Baseline/README.md)
node LocalNode/experiment.js --hardfork amsterdam --baseline --sessions 1 --ballots 10 --registered 25
```

For full setup and additional options, see [LocalNode](LocalNode/README.md),
[Sepolia](Sepolia/README.md), [Baseline](Baseline/README.md) and
[Mode C experiments](<Mode C/EXPERIMENTS.md>).

---

# Retrieve Ballot Data from IPFS

After vote submission, encrypted ballots are uploaded to IPFS.

The CID of each ballot is stored in the generated output files under the `data/` directory.

For example, a stored ballot record may contain:

```json
{
  "cid": "QmXDZmPr5Fsb37qMbN3Jd3PSEp19mFsrEyt6BcFX3ABuKB"
}
```

Copy the CID and retrieve the stored ballot content using the local IPFS gateway:

```text
http://localhost:8080/ipfs/<CID>
```

Example:

```text
http://localhost:8080/ipfs/QmXDZmPr5Fsb37qMbN3Jd3PSEp19mFsrEyt6BcFX3ABuKB
```

Open the link in a browser to view the stored ballot data.

---

# Notes

- Keep the Hardhat node running when executing a single mode directly.
- Keep the IPFS daemon running while executing the workflow.
- Run commands inside the selected mode folder.
- Mode A and Mode B use three preparation parameters.
- Mode C uses five preparation parameters because it requires trustee and threshold configuration.
- If the folder name contains a space, wrap it in quotes, such as `cd "Mode A"`.

---

# Contributors

- **Leader**: M.Sc. IT. Khoa Tan VO
- **Members**: Phi-Thong Vo-Van, Quang-Vu Pham
