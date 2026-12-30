# Local Node Experiments

The launcher starts a local Hardhat node with the experimental Amsterdam
hardfork, runs the experiment, then stops the node. Port 8545 must be free.
E1–E3 also need a running IPFS daemon.

## Setup

From the CAMS-V root:

```bash
cd LocalNode && npm ci && cd ..
```

Prepare the mode dependencies, voter data and PTAU file as described in the
[root README](../README.md). For E5, see [Baseline](../Baseline/README.md).

Before E1–E3, turn off IPFS reproviding and restart the daemon:

```bash
ipfs config Reprovider.Interval 0
ipfs daemon
```

With the default setting, Kubo 0.29 can hold its pin lock while it republishes
stored ballots, about one minute after startup. Ballot uploads then block and
runs fail after five minutes.

## Run

```bash
# Short E1 check
node LocalNode/experiment.js --hardfork amsterdam --e1 --scenario BASE --sessions 1 --ballots 3

# E1, E2 and full E3
node LocalNode/experiment.js --hardfork amsterdam --e1
node LocalNode/experiment.js --hardfork amsterdam --e2
node LocalNode/experiment.js --hardfork amsterdam --e3-all

# E5
node LocalNode/experiment.js --hardfork amsterdam --baseline --sessions 5 --ballots 100 --registered 1000
```

Use `--hardfork osaka` to reproduce the results under the tag `v1-experiments`.
E1 and E2 default to five sessions and 100 measured ballots plus one warm-up
per run. E3 uses fixed test cases. Commit the source for final E1–E3 runs, or
use `--allow-dirty` for development.

## Results

Results are collected under `data/results/E1`–`E3` and `E5`. The node log and
`network.json` are under `LocalNode/results/`. The recorded hardfork comes from
the launcher configuration and is checked against the node instance. Running a
separately started node may leave the hardfork as `UNKNOWN`.

Amsterdam uses higher transaction gas limits for compatibility. Gas limits are
not the gas used. The experimental Amsterdam rules are not proof of Sepolia's
active hardfork.
