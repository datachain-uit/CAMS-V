# Sepolia: BASE acceptance experiments

This runs the current CAMS-V Mode A, B and C contracts and ballot pipeline on
Sepolia in a separate workspace. BASE uses 1,000 prepared credentials, two
candidates, one selection, and C(2/3). All three use the CA-relayed path.
It measures acceptance only. It does not perform aggregation or tallying, and
leaves each election active until its actual deadline. The experiment does not
simulate a production deployment or guarantee transaction finality.

The original Mode A/B/C files and their experiment results are not modified.
The runner freezes a copy of the source and reuses the existing circuit cache
when there is a matching entry. A cache miss triggers a build in the workspace.
Proving artifacts and the shared PTAU file are required.

## Before running

1. Start local IPFS and make sure the prepared 1,000-voter fixtures and mode
   dependencies are present. No local Hardhat node is needed.
2. Copy `.env.example` to `.env`. Set a Sepolia RPC URL and at least five
   distinct test account private keys, comma separated, in this order for all
   modes: CA, aggregator, trustee 1, trustee 2, trustee 3.
   Keys must belong to dedicated test accounts. Never use a funded mainnet key.
3. Fund the first account with Sepolia ETH. It deploys, configures and submits
   transactions in these acceptance-only runs. The other accounts represent
   trustees and the aggregator. In Mode C the workspace maps these roles to the
   indices expected by the existing scripts. All accounts are controlled locally and thus
   do not represent independent real-world trustees.

`.env` and `results/` are ignored by Git. RPC endpoints can contain API keys.
Do not share `.env` or an unreviewed log that contains sensitive endpoint data.
The runtime workspace contains voter credentials and decryption shares. Do not
upload the workspace. Share result files only after reviewing them.

## Run

From the CAMS-V root:

```bash
node Sepolia/sepolia.js --dry-run
node Sepolia/sepolia.js --sessions 1 --ballots 5
node Sepolia/sepolia.js --sessions 5 --ballots 100
```

The default is one session with five measured ballots and one warm-up per
mode. Use `--modes A,B,C` to choose modes and `--warmup 1` to set warm-ups.
Mode order is randomized each session and recorded in `outcomes.json`.
Runs stop on the first failed job to avoid continuing transactions after a
failure. Sepolia RPC access and Sepolia ETH are required; network confirmation
and provider delays may make each job much slower than a local run.

Each batch is written under `Sepolia/results/<batch-id>/`. See `outcomes.json`,
`batch.log`, and `results/Mode <X>/SEPOLIA/BASE/<run-id>/ballots.csv` and
`run.json`. The workspace is retained for inspection and contains secrets.
Setup and transaction logs may contain public addresses and transaction hashes.
Use a separate reviewed export for sharing. No live Sepolia run is performed
by installing or previewing this runner.

OAL ends at the first transaction receipt, not finality. Gas and timing depend
on network, RPC, IPFS and host conditions. Compare only measurements with
matching workload, source, circuit and submission path. Earlier experiments
remain associated with the source version that produced them.
