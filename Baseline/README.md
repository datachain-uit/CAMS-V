# Baseline Experiments

E5 compares CAMS-V with three implementations under their own configurations:
Sangraula uses Merkle depth 20, ElSheikh uses the 63-bit prototype, and Emami
uses batches of ten.

## Sources and licensing

- Sangraula: [zkp-voting4](https://github.com/purusang/zkp-voting4), the
  source recorded in the original local clone.
- ElSheikh: [zk-Evote-HTLP](https://github.com/mhgharieb/zk-Evote-HTLP).
- Emami: [off-chain-evoting](https://github.com/ashkanemami/off-chain-evoting).
  `zoff-hardhat` is the adapted Hardhat implementation used in E5.

The baseline implementations are adapted from the original authors' projects.
Their licensing terms are separate from the CAMS-V MIT license.

## Setup

From the CAMS-V root, install each baseline's dependencies:

```bash
cd Baseline/zkp-voting4 && npm ci --ignore-scripts && cd ../..
cd Baseline/zoff-hardhat && npm ci && cd ../..
cd Baseline/zk-Evote-HTLP/63-bit/multi-approval && npm ci && cd ../../../..
```

Sangraula's lifecycle scripts are disabled because its `prepare` script can
replace the proving key. Emami requires Docker and `zokrates/zokrates:0.7.6`.

### Proof artifacts

The six required proof artifacts are stored as split archive parts under
`reproduction/artifacts/`. From the CAMS-V root, verify and extract them:

```bash
sha256sum -c reproduction/SHA256SUMS
cat reproduction/artifacts/baseline.tar.gz.part* | tar -xz -C Baseline
node Baseline/artifacts.js check
```

Keep the proving artifacts matched to their verifier contracts. Regenerating a
key creates a different setup.

To recreate the parts from an existing installation:

```bash
tar -czf baseline-proof-artifacts.tar.gz -C Baseline \
  zkp-voting4/keys/Verifier.zkey \
  zk-Evote-HTLP/63-bit/multi-approval/build/castVote_mainFinal.zkey \
  zk-Evote-HTLP/63-bit/multi-approval/build/castVote_main_js/castVote_main.wasm \
  zk-Evote-HTLP/63-bit/multi-approval/build/verifier_castVote_main.json \
  zoff-hardhat/circuit/voteBatch/out \
  zoff-hardhat/circuit/voteBatch/proving.key
split -b 90M -d -a 2 --numeric-suffixes=1 baseline-proof-artifacts.tar.gz reproduction/artifacts/baseline.tar.gz.part
sha256sum reproduction/artifacts/baseline.tar.gz.part* reproduction/artifacts/ptau17.part* > reproduction/SHA256SUMS
```

## Run

Use the local launcher from the CAMS-V root. Port 8545 must be free.

```bash
# Short check
node LocalNode/experiment.js --hardfork osaka --baseline --sessions 1 --ballots 10 --registered 25

# E5
node LocalNode/experiment.js --hardfork osaka --baseline --sessions 5 --ballots 100 --registered 1000
```

Add `--system sangraula`, `--system elsheikh` or `--system emami` to run one
baseline. Emami requires a multiple of ten measured ballots and uses a
10-ballot warm-up batch. Its gas is reported per ballot by dividing batch gas.

## Results

Review files are collected in `data/results/E5/`. `runs.csv` contains gas and
OAL for each run. `summary.csv` reports means across runs, including the mean
of run medians and P95 values, not percentiles of pooled ballots. Emami ballots
in the same batch share an acceptance transaction.
