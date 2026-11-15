# Mode A: R3 partial-decryption and tally repair

Ballot verification remains in the CA as described in `R1_FIX.md`. Partial
decryption and final tally verification run on-chain. Mode A retains three
registered trustees and a fixed threshold of two.

The default scripts keep CA/admin (`signers[0]`), aggregator (`signers[1]`)
and the three trustees (`signers[2]`, `[3]`, `[4]`) on separate accounts.
Registration writes `Trustee_1.json`, `Trustee_2.json` and `Trustee_3.json`;
the partial-decryption script submits the first two trustees to meet 2-of-3.
Existing deployments retain their original roles: deploy/register a new election
to use this account layout. Old `Admin_Trustee.json` files are not used.
The local DKG script still generates all shares on one machine.

## Configuration and state

Before activation, registration stores every trustee's DKG public-share key,
ID and address. These and the aggregator address are locked at activation.
`startElection` requires all three trustee keys and checks that the installed
partial/tally verifier dimensions match the candidate count. The deployment
creates its own immutable tally verifier; `scripts/deploy.js` records that
verifier's address instead of deploying a disconnected verifier.

`submitVote` increments `acceptedVoteCount`. The supported count range is
0 through 2^32-1. The count is used as the upper bound for every candidate's
decoded result and as a public tally input.

After `endElection`, the configured aggregator publishes C1/C2 totals exactly
once, with exactly one pair per candidate. Canonical curve coordinates are
checked, and totals are stored in contract state, not just emitted in events.

## Partial decryption

`PartialDecryptionProof(nCandidates)` proves, for the registered trustee key:

```
PK_i = s_i * G
D_ij = s_i * C1_j        for every candidate j
```

Only `s_i` is private. It must be a canonical subgroup scalar. C1 points must
lie in the prime-order subgroup. The complete Edwards multiplication helper
supports identity points and zero ciphertext sums.

Public signals, in order, are:

```
binding, context, PKx, PKy, C1x[], C1y[], Dx[], Dy[]
```

`binding = Poseidon(context, s_i)`. The context is a field-reduced Keccak hash
of the R3 domain tag, chain ID, voting-contract address and election hash.
For two candidates the verifier has 12 public signals, not the old `[1]`.

`submitPartialDecryption(a,b,c,binding,D_points)` constructs those signals from
the caller's registered key, the stored totals and submitted D points. It
verifies before storing D, marking the trustee as published and incrementing
the threshold. The old `verifyPartialProof`/`publishPartialDecryption` write
API and `lastVerifyPassed` flag are removed. A partial can be submitted only
once per trustee, after totals are frozen and before results are revealed.

## Final tally

`BatchTallyValidity(2,nCandidates,nSelections)` proves:

```
counts_j * G = C2_j - sum_i(lambda_i * D_ij)
0 <= counts_j <= acceptedVoteCount < 2^32
sum_j(counts_j) = acceptedVoteCount * nSelections
```

Its public signals are:

```
binding, context, maxVotes, C2x[], C2y[], Dx[][], Dy[][], lambda[], counts[]
```

The arrays are flattened in candidate-major order. For two candidates there
are 19 signals. The output is `Poseidon(context,counts[0])`; `valid=1` and
unconnected private result points are removed.

`revealResults(counts,trustees,a,b,c,binding)` requires Ended, frozen totals,
two distinct trustees with verified stored partials, and no prior result.
It derives the Lagrange coefficients from the selected registered IDs modulo
the BabyJubJub subgroup order using the modular-exponentiation precompile.
The caller cannot supply arbitrary coefficients, C2 or D. The contract builds
the public statement from state and verifies it before writing any counts.
It also checks the count sum against `circuitSelections()` from the generated
verifier. `prepare.js` sets the same selection count in the vote and tally
circuits; it is a compiled election rule, never a tally-submitter argument.
The stateless tally verifier has no separate result-publishing entry point.

## Scripts and measurements

`utils/tally.js` supplies proof conversion, state reads and a bounded BSGS
solver. BSGS uses O(sqrt(acceptedVoteCount)) time and memory, handles zero,
and throws if a point has no log within the bound. It never converts an
unknown result into a count.

`prepare_aggregation.js` now fetches every accepted ballot CID, recomputes
its ciphertext hash and checks subgroup membership. It includes every event
once, including identical ciphertexts attached to distinct accepted ballots,
and fails on unavailable/mismatched content instead of silently skipping it.
`partial.js` and `tally.js` read stored totals/partials instead of looking back
only a fixed number of blocks.

`prepare.js` configures the candidate count of both R3 circuits while retaining
their public inputs. Both normal and measurement builds use the same Solidity
verifier adapter, generated from the vkey's public-signal count. Partial
decryption is measured per scenario because it now depends on candidate count.
Historical setup/constraint/gas measurements must be regenerated. For the
current two-candidate instance: PartialDecryption has 15,050 constraints and
TallyValidity has 22,865 constraints under the existing build configuration.
Solidity optimization is enabled to keep the voting contract deployable under
the EVM runtime code-size limit.

## Rebuild and validation

From `Mode A`:

```bash
node scripts/circom.js PartialDecryption TallyValidity
npm run test:r3
npm run test:r1
```

Use `node scripts/run_all.js localhost` for the existing full application
pipeline. It rebuilds/deploys/registers, runs votes, ends the election and then
aggregates/decrypts/tallies. If running stages manually, run `npm run end`
before aggregation. Deploy/register again; old contracts, keys and proofs
cannot use the new ABI. R1's vote circuit remains a separate build if needed.

The R3 regression uses real proofs and an ephemeral chain. It covers tampered
partials, wrong PK/C1/context, scalar aliases and non-subgroup points, missing
or duplicate trustees, forged counts/weights/C2, insufficient threshold,
early/repeated reveal, legacy bypasses and cross-contract proof replay. It
also checks BSGS through 100,001, a real circuit proof for count 10,001, zero
ballots/identity points and repeated scenario preparation. Assertion errors
from deliberately invalid witnesses are expected; the final line must be
`Mode A R3 regression tests: PASS`.

Tests do not overwrite election data or deployment addresses. CID fixtures
are in-memory; live IPFS transport and all measurement scenarios are not run.

## Remaining trust boundary

The CA remains trusted for ballot admission; the local DKG/registration setup
remains trusted to supply consistent shares/public keys. The aggregator is
trusted to publish the actual totals of accepted ciphertexts. The updated
aggregation script checks this locally, but the contract does not verify a
proof that those totals equal the sum of every accepted ballot. This repair
proves decryption and counts against the frozen totals; it is not an on-chain
proof of aggregation or protection against a colluding CA/aggregator.
