# Mode C Experiments

Mode C uses trustee approvals for ballot acceptance. E2 compares threshold
configurations, and E3 checks availability, direct submission and selected
acceptance and tallying boundaries.

## Run E2 and E3

From the CAMS-V root, start IPFS and leave port 8545 free:

```bash
# Threshold configurations: 2/3, 2/5, 3/5, 3/7 and 4/7
node LocalNode/experiment.js --hardfork osaka --tn2

# All E3 cases
node LocalNode/experiment.js --hardfork osaka --tn3-all

# Preview E3 without running it
node run_experiments.js --tn3-all --dry-run
```

E2 defaults to five sessions with one warm-up and 100 measured ballots per
configuration. E3 uses fixed test cases, independently of `--sessions` and
`--ballots`. For dependencies and results, see the [main README](../README.md).

## E3 cases

Six availability cases run for both C(2/3) and C(4/7), with three trials per
case. The approval deadline is 5 seconds and injected delays are 6 seconds.

| Case | Condition | Expected outcome |
| --- | --- | --- |
| `SLOW_REDUNDANT` | Enough timely approvals despite delayed trustees | Accepted |
| `SLOW_CRITICAL` | A delayed approval is needed | Timeout |
| `OFFLINE_BOUNDARY` | Exactly `t` trustees are available | Accepted |
| `OFFLINE_INSUFFICIENT` | Fewer than `t` trustees are available | Not submitted |
| `REFUSE_INSUFFICIENT` | Refusals prevent reaching `t` | Not submitted |
| `LATE_RECOVERY` | Timeout, then a new valid ballot | Timeout, then accepted |

E3 also runs seven additional jobs with fresh elections:

| Case | Expected outcome |
| --- | --- |
| `A_CA_BYPASS` | Mode A accepts a record submitted by a dishonest CA after bypassing verification |
| `B_CID_SUBSTITUTION` | Mode B accepts a valid proof with a substituted ciphertext reference |
| `C_CORRUPT_THRESHOLD` | One corrupt approval is rejected, while two corrupt approvals can be accepted |
| `C_DIRECT_NO_CA` | Mode C accepts a direct submission without CA relay |
| `A_AGGREGATE_MISMATCH`, `B_AGGREGATE_MISMATCH`, `C_AGGREGATE_MISMATCH` | The honest trustee script refuses an incorrect aggregate |

Each additional job has a valid control and three checks. The aggregate checks
repeat the trustee script against the same incorrect aggregate in one election.
They are not independent elections and do not test every trustee separately.
These are functional checks, not estimates of deployment availability.

To select a single case, use its full scenario ID, for example:

```bash
node LocalNode/experiment.js --hardfork osaka --tn3-all --scenario C_DIRECT_NO_CA
```

## OAL fields

For an accepted ballot, `endToEndMs` is the sum of:

| Field | Interval |
| --- | --- |
| `prepareMs` | Prepare and prove the ballot |
| `uploadMs` | Upload the ciphertext and obtain its CID |
| `preacceptMs` | Prepare the approval request and collect enough signatures |
| `submitToReceiptMs` | Submit the transaction and receive its receipt |

`acceptancePhaseMs` is `preacceptMs + submitToReceiptMs`. The threshold-only
collector timing is stored separately as `timeToThresholdMs`. Encryption,
witness and proof-generation timings are parts of `prepareMs`, not additional
stages. OAL statistics use accepted measured ballots and exclude warm-up.

## Direct submission

Mode C also supports direct submission without CA relay. With a prepared local
election fixture, a dedicated Hardhat node and IPFS, run from `Mode C/`:

```bash
node scripts/prepare.js 1000 2 1 3 2
PTAU="../Mode B/circuits/powersOfTau28_hez_final_17.ptau" \
CAMS_CIRCUIT_CACHE_DIR=../data/circuit-cache CAMS_LOCAL_ADVANCE_TIME=1 \
CAMS_SUBMISSION_MODE=direct CAMS_MEASURED_BALLOTS=10 CAMS_WARMUP_BALLOTS=0 \
node scripts/run_all.js --reuse-circuits
```

This is a local prototype with simulated trustee processes. Keep direct-path
measurements separate from CA-relayed measurements.
