# Mode C: bound threshold decryption and tally

Ballot acceptance remains trustee-assisted: each worker checks the ballot
proof/configuration/CID before signing, and the voting contract checks a
threshold of distinct registered signatures. R3 repairs the later decryption
and tally stages with on-chain proof verification. Default configuration:
seven trustees, threshold four, two candidates, one selection per ballot.

## Configuration and frozen data

Registration stores every trustee's ID, address and DKG public-share key.
Trustees, threshold, keys and aggregator are locked after activation.
`startElection` requires every key, the partial/tally circuit dimensions, a
tally circuit built for the configured threshold, and the same candidate and
selection rule in the ballot and tally verifiers.

Each accepted signature-backed ballot increments `acceptedVoteCount`. After
`endElection`, the configured aggregator publishes exactly one canonical C1/C2
pair per candidate, once. Totals are stored on-chain. The voting contract
creates its own immutable tally verifier; the deploy script records that
address. The standalone verifier cannot record election results.

## Atomic partials

`PartialDecryptionProof(nCandidates)` proves the canonical share relation
`PK_i = s_i*G` and `D_ij = s_i*C1_j` for every candidate, with subgroup checks
on C1. The only private input is `s_i`. Its public signals are:

```
binding, context, PKx, PKy, C1x[], C1y[], Dx[], Dy[]
```

For two candidates there are 12 signals. The output binding is
Poseidon(context,share); the context includes chain ID, voting-contract
address and election hash. `submitPartialDecryption(a,b,c,binding,D_points)`
constructs signals from the registered caller key, stored C1 and supplied D.
Verification/storage/threshold increment occur in the same transaction.
Wrong, duplicate, unrelated or cross-contract proofs cannot consume a slot.
The former two-transaction proof/flag/publish API is removed.

## Tally for a configured threshold

`BatchTallyValidity(threshold,nCandidates,nSelections)` exposes:

```
binding, context, maxVotes, C2x[], C2y[], Dx[][], Dy[][], lambda[], counts[]
```

Arrays are flattened in candidate-major order. The default 4/7 instance has
29 public signals. The circuit proves, for each candidate:

```
counts_j * G = C2_j - sum_i(lambda_i * D_ij)
0 <= counts_j <= maxVotes < 2^32
sum_j(counts_j) = maxVotes * nSelections
```

`revealResults(counts,trustees,a,b,c,binding)` requires exactly the configured
number of distinct registered trustees with verified partials. It derives
their Lagrange coefficients modulo the BabyJubJub subgroup order; the caller
does not supply lambda, C2 or D. The full statement is constructed from state
and checked against the installed verifier. Count conservation is also checked
on-chain against the compiled `circuitSelections()` rule. Results can be
recorded only after ending and only once.

## Scripts, builds and tests

The application fetches and hash-checks every accepted ballot CID when
aggregating, counts identical ciphertexts from distinct ballots separately,
and refuses unavailable/mismatched content. Partial/tally scripts read stored
data, avoiding fixed event-lookback windows. Partial submission can use any
available local trustee shares until the configured threshold is reached.
Tally selects enough verified stored partials and uses BSGS bounded by the
accepted ballot count, including zero and counts above 10,000.

`prepare.js` propagates candidate count, selection count and threshold into
the appropriate circuits/scripts. The normal and measurement build paths
generate the same verifier adapter and circuit metadata. PartialDecryption
now varies with candidate count and is measured per scenario. Default R3
constraint counts are 15,050 (partial) and 38,941 (tally); historical setup,
constraint and gas measurements must be regenerated.

From `Mode C`:

```bash
node scripts/prepare.js 1000 2 1 7 4
node scripts/circom.js PartialDecryption TallyValidity VoteProofCombined
npm run test:r3
npm run test:r1
node test/collector.smoke.test.js
```

The R3 regression uses real ballot proofs approved by the same trustee helper
as workers, actual threshold signatures, partial proofs and tally proofs. It
covers a 4/7 election, changed partials/keys/context, insufficient partials,
duplicate/missing/reordered selected trustees, forged coefficients/counts,
wrong count sums, early/repeated reveal, legacy bypasses and replay. It also
checks BSGS through 100,001, a real tally proof for 10,001, an empty election,
and a temporary compiled four-candidate/two-selection scenario. Deliberately
invalid witnesses print assertion errors; successful completion ends with
`Mode C R3 regression tests: PASS`.

Tests do not overwrite application data or deployment addresses. They use an
ephemeral chain and in-memory CID content; live IPFS transport, worker IPC and
all measurement scenarios are not covered. `run_all.js localhost` rebuilds,
deploys/registers, votes, ends, aggregates, decrypts and tallies. For manual
stages run `npm run end` before aggregation. Redeploy/register again before
using the new ABI; existing bytecode and proofs are not upgraded by edits.

## Trust boundary

Ballot admission still assumes fewer than the signing threshold collude and
that honest workers use the trusted vkey. DKG/registration is trusted to
supply consistent keys. Aggregation remains trusted: the contract does not
prove that frozen totals equal the sum of all accepted ciphertexts. The
updated script verifies aggregation locally; the on-chain R3 guarantee is
decryption/count correctness against frozen totals, not end-to-end tally
verifiability or protection against a colluding aggregator/signing threshold.
