# CAMS-V: Context-Aware Multi-Strategy Verification Framework for Blockchain-Based E-Voting

CAMS-V is a blockchain-based e-voting prototype that supports multiple ballot verification strategies within a unified election workflow.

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
├── run_experiments.js          # Root runner for TN1, TN2 and TN3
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

Each mode is an independent Hardhat project. Enter the mode that you want to run and install dependencies.

For Mode A:

```bash
cd "Mode A"
npm install
```

For Mode B:

```bash
cd "Mode B"
npm install
```

For Mode C:

```bash
cd "Mode C"
npm install
```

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

# How to Run

The following steps should be executed inside the folder of the selected mode.

For example:

```bash
cd CAMS-V
cd "Mode A"
```

or:

```bash
cd CAMS-V
cd "Mode B"
```

or:

```bash
cd CAMS-V
cd "Mode C"
```

---

## 1. Start a Local Ethereum Node

Run the local Hardhat blockchain in a separate terminal and keep it running during the experiment:

```bash
npx hardhat node
```

---

## 2. Prepare the Dataset and Election Parameters

Open another terminal and enter the same mode folder.

For Mode A and Mode B, initialize the election data with the following format:

```bash
node scripts/prepare.js <num_voters> <num_candidates> <num_choice>
```

### Parameters for Mode A and Mode B

| Parameter      | Description                              |
| -------------- | ---------------------------------------- |
| num_voters     | Number of voters                         |
| num_candidates | Number of candidates                     |
| num_choice     | Number of choices allowed in each ballot |

### Example for Mode A and Mode B

```bash
node scripts/prepare.js 100 3 1
```

This example prepares an election with:

- 100 voters
- 3 candidates
- 1 selectable choice per ballot

---

For Mode C, initialize the election data with the following format:

```bash
node scripts/prepare.js <num_voters> <num_candidates> <num_choice> <num_trustees> <threshold>
```

### Parameters for Mode C

| Parameter      | Description                                                     |
| -------------- | --------------------------------------------------------------- |
| num_voters     | Number of voters                                                |
| num_candidates | Number of candidates                                            |
| num_choice     | Number of choices allowed in each ballot                        |
| num_trustees   | Number of trustees participating in threshold approval          |
| threshold      | Minimum number of trustee approvals required to accept a ballot |

### Example for Mode C

```bash
node scripts/prepare.js 100 3 1 3 2
```

This example prepares an election with:

- 100 voters
- 3 candidates
- 1 selectable choice per ballot
- 3 trustees
- threshold of 2 approvals

---

## 3. Execute the Full Workflow

Run the complete experiment inside the selected mode folder:

```bash
node scripts/run_all.js
```

This script executes the main phases of the CAMS-V workflow, including:

- voter registration
- vote submission
- ballot verification according to the selected mode
- ciphertext aggregation
- partial decryption
- final tally verification

---

# Collected experiment results

After a batch finishes, the TN1/TN2/TN3, Sepolia and baseline runners also
create and copy review files into `data/results/E1` through `E5`. These
generated directories are not tracked in Git. Open
`data/results/INDEX.csv` to find the batch, its outcome, workload, commit and
locally available Git tags. Each batch remains separate. E3 contains functional
checks. Original results, including failed jobs, remain in their original paths.
E4 also includes `runs.csv` and `summary.csv`, calculated from completed runs.

E1, E2, E4 and E5 retain per-run OAL mean, median and P95 for accepted
measured ballots, excluding warm-up. Median is the middle value, or the
average of the two middle values. P95 uses the nearest-rank method. E4 and E5
also report the mean of the per-run medians and P95 values in `summary.csv`.
These are not percentiles of all pooled ballots. E3 records functional
outcomes. Emami ballots within a batch share an acceptance transaction.

The collection excludes credentials, raw logs, runtime workspaces and binary
proving artifacts. It is for reviewing data, not a complete source artifact.
To add an older batch or update the tag index:

```bash
node utils/collectResults.js add <batch-folder>
node utils/collectResults.js index
```

For an unfinished batch, `add <batch-folder> --include-incomplete` creates a
separate, explicitly labelled snapshot. Git tags must be created intentionally
on the exact measured commit. A dirty or unrecorded source is not made clean by
tagging the current commit.

# Reproduce TN1, TN2 and TN3

For a dedicated local node with an explicitly recorded Osaka or experimental
Amsterdam hardfork, including baseline runs, see [local node experiments](LocalNode/README.md).
For baseline dependencies, compiler settings, and the separately distributed
proof artifacts, see [Baseline reproduction](Baseline/README.md). The compiler
EVM target is not evidence of the node's active hardfork.

Run these commands from the **CAMS-V root** after installing dependencies in all three modes. The real experiments require a running local Hardhat node and IPFS daemon, the `circom` compiler on PATH, and the shared PTAU file at `Mode B/circuits/powersOfTau28_hez_final_17.ptau`.

All three modes enforce the configured voting deadline. For local Hardhat-only
tests, prefix experiment commands with `CAMS_LOCAL_ADVANCE_TIME=1` to advance
the node to the deadline after voting. This changes the clock of the entire
node, so use a dedicated test node. On a real network, do not set this flag
and wait until the deadline before ending the election. The default registration
duration is seven days and can be changed using
`CAMS_ELECTION_DURATION_SECONDS` before running registration.

Ballot encryption samples nonzero subgroup scalars using rejection sampling.
The centralized prototype also uses rejection sampling for threshold-sharing
polynomial coefficients, including zero. Existing election keys and previously
generated ballots are not altered by this change. Register a fresh election to
use newly generated shares.

| Command                         | Workload                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `node run_experiments.js --tn1` | TN1: 5 sessions × 6 scenarios × A/B/C = 90 jobs; 100 measured ballots + 1 warm-up per job; randomized scenario/mode order with a recorded seed |
| `node run_experiments.js --tn2` | TN2: 5 sessions × C(2/3, 2/5, 3/5, 3/7, 4/7) = 25 fresh acceptance jobs; 100 measured ballots + 1 warm-up per job |
| `node run_experiments.js --tn3` | TN3: 12 Mode C robustness cases at 2/3 and 4/7; 42 checked ballot attempts + 12 warm-ups                                                         |
| `node run_experiments.js --tn3-all` | Run all 19 TN3 jobs in one batch: 12 availability jobs, three existing A/B/C checks, one Mode C direct-path job and three aggregate-check jobs, with 66 checks and 19 controls |

Use `--tn3-all` to run the full TN3 set in one batch folder. The existing `--tn3` and `--tn3-security` flags remain available for running either subset separately. The additional checks use N=1000, q=2, s=1 and Mode C 2/3. Both subsets use fixed per-case workloads independent of `--sessions` and `--ballots`. The three aggregate checks in each mode repeat the actual trustee script on the same incorrect aggregate within one election. They are not independent elections and do not test all trustees individually. See [the cases and expected outcomes](<Mode C/EXPERIMENTS.md#tn3-security-trust-boundary-validation>).

The R5 regression test can be run with `R5_BALLOTS=10 node 'Mode C/test/partialAudit.test.js'`. It uses real ciphertext arithmetic and hashes with in-memory blockchain, IPFS and proof fixtures. It checks correct totals, substituted or incomplete totals and missing or inconsistent data before trustees access their shares. It is a control-flow regression test and does not replace end-to-end tests with deployed contracts, real proofs and IPFS.

The runner calls `prepare.js` and `scripts/run_all.js` sequentially in an isolated copy of each mode. TN1 runs the full pipeline; TN2/TN3 run ballot acceptance only. With no group flag, `node run_experiments.js` runs TN1 followed by TN2. TN3 is selected explicitly with `--tn3` and keeps its bounded validation workload, independently of `--sessions`.

TN1/TN2/TN3 reuse matching circuit artifacts by default. The persistent cache is `data/circuit-cache/`, shared across sessions, experiment groups and batches. A cache key covers circuit parameters and transitive includes, Circom/snarkjs versions, the PTAU hash and build helpers; every restored artifact is checked by SHA-256. The cache keeps earlier configurations, so switching scenarios and returning to one does not require rebuilding it. Modes can share artifacts when all fingerprints match. Each job still deploys fresh contracts, registers a new election and executes its own warm-up/measured ballots.

Setup measurements are written only when a circuit is actually built. `run.json` uses `setup.status = REUSED` for a full cache hit, or `PARTIALLY_MEASURED` for a mix. Each cache generation keeps its own `build.json` and `circuit_setup_metrics.csv`, including compile/key/export times, sizes, constraint count and artifact fingerprints. `entry.json` contains the latest generation's measurements too. Rebuilding a key preserves its earlier generations.

For reuse, `setup.reused` records the original measurements, build key, generation, timestamp and source run. `circuit_setup_reused_metrics.csv` copies those original measurements for review even if the original build folder is later removed. Fully reused runs have no **new** `circuit_setup_metrics.csv`; do not treat reuse as zero-second setup samples or duplicate the original Table 5 timings. Review exports include the reused CSV and cache measurement evidence without copying binary artifacts. Add `--rebuild-circuits` when explicitly measuring a fresh setup. Direct mode pipelines also accept `--reuse-circuits`.

To prebuild all TN1/TN2 circuit configurations and save their setup measurements, run from the root:

```bash
node utils/prebuildCircuits.js
```

This runs preparation/build only, with no registration, deployment, voting or tally execution. Hardhat and IPFS are not needed. It uses an isolated source snapshot, leaves the original mode sources unchanged and logs full compiler output to `data/batches/PREBUILD/<ID>/build.log`. That folder also holds a deduplicated `circuit_setup_metrics.csv`, a `setup_catalog.json` mapping builds to mode/scenario/configuration, per-configuration manifests and frozen source provenance. Distinct cache keys are measured once, then reused across matching configurations. Missing/legacy setup measurements trigger a fresh build; later invocations reuse complete measured cache entries. Old cache keys and result folders are preserved. These are **new setup measurements**, not recovery of lost historical timing samples. Prebuilding records the current dirty state honestly; commit validated source before final experiment runs.

Use `--dry-run` to preview, or filter with `--tn1`, `--tn2`, and `--scenario ID`, for example `node utils/prebuildCircuits.js --tn1 --scenario BASE --dry-run`.

Each batch freezes source at startup and saves `source.json` (commit, initial dirty status, source/input hashes), the original source under `source/`, and execution files under `workspace/`. Dependencies are linked from each mode's installed `node_modules`; voter inputs are copied before preparation. Circuit builds, deployment addresses and test constants change only inside `workspace/`, so the experiment does not dirty the original checkout. Later edits to the original checkout do not alter an already running batch. Keep the root `utils/` directory when sharing the runnable source.

Final measurements require a clean Git checkout **at startup**. For development, add `--allow-dirty`; the saved provenance then honestly records `dirty: true`. This flag does not turn a development run into a clean final measurement. After validating changes, commit them before starting the final batch. Terminal output is limited to session/job progress, errors and summary paths; compiler, prover and per-step output remains in `batch.log`.

Add `--dry-run` to preview the plan without running experiments, or `--scenario ID` to select one scenario:

```bash
node run_experiments.js --tn1 --dry-run
node run_experiments.js --tn1 --scenario N100K
node run_experiments.js --tn1 --sessions 1 --ballots 5 --scenario BASE --allow-dirty
node run_experiments.js --tn3 --scenario C23_LATE_RECOVERY --dry-run
```

Each new run saves results under `Mode X/data/experiments/<TN>/<scenario>/<run-ID>/`; batch logs and summaries are under `data/batches/<TN-or-group>/<batch-ID>/`. `run.json` records `sessionId` and frozen-source provenance. Existing result folders are preserved. `blocks.json` marks incomplete blocks `PENDING`, failed blocks `INVALID`, and only fully successful blocks `COMPLETED`. A new invocation creates a new batch; it does not resume an interrupted one. TN3 retains expected rejections as rejected ballots and reports validation PASS/FAIL separately. See [Mode C/EXPERIMENTS.md](<Mode C/EXPERIMENTS.md>) for measurement definitions, circuit reuse and interpretation limits.

After a batch finishes, the runner creates a review bundle at `data/exports/<TN-or-group>/<batch-ID>/`. Upload `data/exports/` to Drive to keep the batches together. Each bundle includes the original batch log/plan/summaries, selected run JSON/CSV files, frozen source and any referenced circuit-setup JSON/CSV files. `bundle.json` separates current measurements from older setup references. Runtime workspaces, dependencies, voter credential files and binary circuit caches are excluded. `SHA256SUMS` verifies the exported files. Failed jobs remain recorded as failures.

To bundle an older finished batch without rerunning experiments:

```bash
node utils/exportExperiments.js data/batches/TN1/<batch-ID>
```

Existing exports are preserved. Repository-relative paths inside each bundle match the original manifests.

Run the batch/session regression checks without starting Hardhat or IPFS:

```bash
node --test 'Mode C/test/circuitReuse.test.js' 'Mode C/test/tn3Validation.test.js' 'Mode C/test/collector.smoke.test.js'
```

---

# Running Each Mode

## Run Mode A

```bash
cd CAMS-V
cd "Mode A"
npm install
npx hardhat node
```

In another terminal:

```bash
cd CAMS-V
cd "Mode A"
node scripts/prepare.js 100 3 1
node scripts/run_all.js
```

---

## Run Mode B

```bash
cd CAMS-V
cd "Mode B"
npm install
npx hardhat node
```

In another terminal:

```bash
cd CAMS-V
cd "Mode B"
node scripts/prepare.js 100 3 1
node scripts/run_all.js
```

---

## Run Mode C

```bash
cd CAMS-V
cd "Mode C"
npm install
npx hardhat node
```

In another terminal:

```bash
cd CAMS-V
cd "Mode C"
node scripts/prepare.js 100 3 1 3 2
node scripts/run_all.js
```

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

- Keep the Hardhat node running while executing the workflow.
- Keep the IPFS daemon running while executing the workflow.
- Run commands inside the selected mode folder.
- Mode A and Mode B use three preparation parameters.
- Mode C uses five preparation parameters because it requires trustee and threshold configuration.
- If the folder name contains a space, wrap it in quotes, such as `cd "Mode A"`.

---

# Contributors

- **Leader**: M.Sc. IT. Khoa Tan VO
- **Members**: Phi-Thong Vo-Van, Quang-Vu Pham
