# Baseline experiments

This folder contains the three evaluated implementations and the measurement
runner. The folder names retain the source project names used in the experiment.
The ElSheikh implementation is the 63-bit prototype, not the 1024-bit version.
Sangraula uses a depth-20 circuit and Emami uses batches of ten.

The runner measures a BASE election with 1,000 registered credentials, two
candidates and one selection. Results are saved in `Baseline/data/baselines/`.
The original project folders and their results are not modified.

## Dependencies

Install Node.js dependencies separately using each project's lockfile:

```bash
cd Baseline/zkp-voting4 && npm ci --ignore-scripts && cd ../..
cd Baseline/zoff-hardhat && npm ci && cd ../..
cd Baseline/zk-Evote-HTLP/63-bit/multi-approval && npm ci && cd ../../../..
```

Emami also requires Docker and the image `zokrates/zokrates:0.7.6`.
All jobs require a running local Hardhat node at port 8545. Record the node
hardfork when comparing gas results.

The Sangraula command disables package lifecycle scripts because its original
`prepare` script regenerates the proving key and verifier. The experiment uses
the existing matching artifacts instead.

## Proof artifacts

The exact proving artifacts are necessary to match the checked-in verifiers.
They are not tracked in Git because they are large. `artifacts.json` lists their
sizes and SHA-256 hashes. This checkout contains local copies if it was prepared
on the original workstation. Verify them with:

```bash
node Baseline/artifacts.js check
```

To import them from the original workstation project layout, run:

```bash
node Baseline/artifacts.js import /home/phithong/zk-voting
```

For another machine, distribute those files separately with the repository,
preserving their paths below `Baseline/`, then run the check command. Do not
regenerate a proving key without also updating its matching verification key
or verifier contract. A generated replacement is a different setup and cannot
be assumed to reproduce the original measurements exactly.

To create one archive for sharing the six required artifacts:

```bash
tar -czf baseline-proof-artifacts.tar.gz -C Baseline \
  zkp-voting4/keys/Verifier.zkey \
  zk-Evote-HTLP/63-bit/multi-approval/build/castVote_mainFinal.zkey \
  zk-Evote-HTLP/63-bit/multi-approval/build/castVote_main_js/castVote_main.wasm \
  zk-Evote-HTLP/63-bit/multi-approval/build/verifier_castVote_main.json \
  zoff-hardhat/circuit/voteBatch/out \
  zoff-hardhat/circuit/voteBatch/proving.key
```

Extract the archive into `Baseline/` on the other machine, then check it:

```bash
tar -xzf baseline-proof-artifacts.tar.gz -C Baseline
node Baseline/artifacts.js check
```

## Run

From the CAMS-V root:

```bash
node Baseline/run_baselines.js --dry-run --sessions 5 --ballots 100
node Baseline/run_baselines.js --sessions 5 --ballots 100
```

The default without options is one session and ten measured ballots. Use
`--system sangraula`, `--system elsheikh`, or `--system emami` to run one
implementation. Emami's measured ballot count must be a multiple of ten.
The runner records run-level and ballot-level results, proof-artifact hashes,
compiler settings and node information. Gas and timing comparisons remain
conditional on each system's distinct cryptographic and batching parameters.
For OAL, `runs.csv` reports the mean, median and nearest-rank P95 of accepted
measured ballots in each run. `summary.csv` reports the mean of the per-run
medians and P95 values, not percentiles of pooled ballots. Ballots within an
Emami batch share a batch acceptance transaction.
