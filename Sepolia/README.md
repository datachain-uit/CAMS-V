# Sepolia Experiments

E4 measures ballot acceptance on Sepolia for Modes A, B and C using the
CA-relayed path. The configuration is 1,000 voters, two candidates, one
selection and C(2/3). Aggregation and tallying are not run.

## Setup

1. Start IPFS and prepare the mode dependencies, 1,000-voter data and PTAU file
   described in the [root README](../README.md).
2. Copy the example configuration:

   ```bash
   cp Sepolia/.env.example Sepolia/.env
   ```

3. In `Sepolia/.env`, set the RPC URL and five distinct test private keys in
   this order: CA, aggregator, trustee 1, trustee 2, trustee 3. Fund the CA
   account with Sepolia ETH. No local Hardhat node is required.

Use dedicated test accounts. Do not share `.env` or the runtime workspace,
which contains sensitive information.

## Run

From the CAMS-V root:

```bash
# Preview or run a small check
node Sepolia/sepolia.js --dry-run
node Sepolia/sepolia.js --sessions 1 --ballots 5

# E4
node Sepolia/sepolia.js --sessions 5 --ballots 20
```

Each run includes one warm-up ballot. Use `--modes A,B,C` to choose modes.
The runner stops if a job fails.

## Results

Review files are collected in `data/results/E4/`. Original runs and logs are
under `Sepolia/results/`. OAL ends at the first transaction receipt, not
transaction finality. Network and RPC conditions affect the measurements.
