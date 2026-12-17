# Osaka and Amsterdam experiments

This directory launches an isolated local Hardhat 2.30.0 node with an explicit
`osaka` or experimental `amsterdam` hardfork, runs an existing CAMS-V or
baseline runner, and stops its own node afterwards. It does not use Sepolia.
The same node package, block gas limit and compiler settings should be used
when comparing the two hardforks. Amsterdam support is experimental and may
differ from Sepolia's actual rules.

The launcher requires port 8545 to be free and local IPFS for CAMS-V. It will
not replace an already running node. Install its isolated dependency once:

```bash
cd LocalNode
npm ci
cd ..
```

From the CAMS-V root, examples:

```bash
# Small three-mode BASE checks, one warm-up and three measured ballots per job.
node LocalNode/experiment.js --hardfork osaka --tn1 --scenario BASE --sessions 1 --ballots 3
node LocalNode/experiment.js --hardfork amsterdam --tn1 --scenario BASE --sessions 1 --ballots 3

# Full TN1 and TN2. TN3 uses its predefined functional cases.
node LocalNode/experiment.js --hardfork osaka --tn1 --sessions 5 --ballots 100
node LocalNode/experiment.js --hardfork osaka --tn2 --sessions 5 --ballots 100
node LocalNode/experiment.js --hardfork osaka --tn3-all

# Baselines, each using their existing native workload and adapters.
node LocalNode/experiment.js --hardfork osaka --baseline --sessions 5 --ballots 100 --registered 1000
node LocalNode/experiment.js --hardfork amsterdam --baseline --sessions 1 --ballots 10 --registered 1000
```

The full TN runners require a clean Git checkout. Use `--allow-dirty` only for
development checks, or commit the intended source first. This is passed through
to the existing TN runner. TN3 uses its fixed case workloads. `--ballots` and
`--sessions` do not redefine those cases. See the root README for other options.

Baseline source and runner are in `../Baseline/`. Follow its README to install
dependencies and obtain the separately distributed proving artifacts. Baseline
outputs are placed under the launcher's own result directory and are collected
in `data/results/E5/`. A baseline job can be selected with
`--system sangraula`, `--system elsheikh` or `--system emami`. Emami requires
the measured ballot count to be a multiple of 10 and uses a 10-ballot warm-up.
Its figures represent amortized batch gas and batch-completion latency.

Every launcher run records `network.json`, the node log and an outcome under
`LocalNode/results/<id>_<hardfork>_<target>/`. CAMS-V TN batches also record a
copy of the network information in `data/batches/<TN>/<id>/network.json` and
`plan.json`. The network's instance ID is checked against the launcher's
metadata. Completed individual TN and baseline `run.json` files also include
`networkExecution` for review. For ordinary `node run_experiments.js` runs without the launcher,
RPC client and instance information are recorded if available, but hardfork is
`UNKNOWN`: Hardhat's RPC metadata does not directly state the active fork.

Amsterdam uses an 80,000,000 transaction gas limit in the isolated CAMS-V
workspace, and a baseline Hardhat-runtime preload, to avoid deployment failures
from the older default limit. The copied Emami adapter also uses this limit for
its batch transaction instead of the default 8,000,000. These are transaction
limits, not reported `gasUsed`. The same baseline runner and adapters are used
for both hardforks. The launcher records the selected node settings with each
batch and verifies that the baseline runner connects to its node instance.
Inspect `node.log` and the TN batch log on failures. Experiments already saved
under other batches are not overwritten.
