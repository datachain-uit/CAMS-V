# Mode B: bound partial decryption and tally

Mode B still verifies ballot proofs on-chain through `submitVoteWithProof`.
The R3 repair additionally verifies partial decryption and final results
against stored election data. The default instance has three trustees, a
threshold of two, two candidates and one selection per accepted ballot.

The default scripts keep CA/admin (`signers[0]`), aggregator (`signers[1]`)
and the three trustees (`signers[2]`, `[3]`, `[4]`) on separate accounts.
Registration writes `Trustee_1.json`, `Trustee_2.json` and `Trustee_3.json`;
the partial-decryption script submits the first two trustees to meet 2-of-3.
Existing deployments retain their original roles: deploy/register a new election
to use this account layout. Old `Admin_Trustee.json` files are not used.
The local DKG script still generates all shares on one machine.

## Configuration and stages

Registration stores each trustee's ID/address and DKG public-share key.
Trustees, keys and aggregator are configurable only before activation.
`startElection` checks verifier dimensions and requires the ballot and tally
verifiers to report the same candidate/selection rule. `acceptedVoteCount`
increments only after a ballot proof is accepted.

After `endElection`, the aggregator publishes exactly one canonical C1/C2 pair
per candidate, once. These totals are stored on-chain and cannot be replaced.
The voting contract creates its own immutable tally verifier; deployment
records this address rather than deploying a disconnected tally contract.

## Proof statements and APIs

`PartialDecryptionProof(nCandidates)` exposes:

```
binding, context, PKx, PKy, C1x[], C1y[], Dx[], Dy[]
```

Only the canonical secret share is private. It proves `PK_i = s_i*G` and
`D_ij = s_i*C1_j` for every candidate. C1 must be in the prime-order subgroup.
There are 12 public signals for two candidates. `binding` is
Poseidon(context,share); context includes chain ID, contract and election hash.

`submitPartialDecryption(a,b,c,binding,D_points)` constructs signals from the
caller's registered key, frozen C1 and submitted D. Verification and storage
are atomic. Only then does the trustee count toward the decryption threshold.
The old proof/flag/publish API is removed.

`BatchTallyValidity(2,nCandidates,nSelections)` exposes:

```
binding, context, maxVotes, C2x[], C2y[], Dx[][], Dy[][], lambda[], counts[]
```

For each candidate it proves `counts_j*G = C2_j - sum_i(lambda_i*D_ij)` and
`0 <= counts_j <= maxVotes`, with 32-bit counts. It additionally requires:

```
sum_j(counts_j) = maxVotes * nSelections
```

There are 19 public signals for the default instance. `revealResults` derives
Lagrange weights from two distinct registered IDs, reads their verified D and
frozen C2, and builds the entire public statement from state. The caller
cannot substitute weights or ciphertexts. It checks count conservation using
`circuitSelections()` from the generated verifier, and verifies the proof
before recording counts. Ended and no prior result are mandatory.

## Scripts and validation

The application uses CID-checked aggregation over every accepted vote event,
stored totals/partials rather than short event lookbacks, and a BSGS decoder
bounded by `acceptedVoteCount` rather than a fixed 10,000. Identity points and
an election with zero ballots are supported. Counts above 2^32-1 are outside
the configured range.

`prepare.js` sets candidate count in both R3 circuits and the same selection
count in vote/tally circuits. Normal and measurement builds share the verifier
adapter/metadata generator. Partial decryption is measured per scenario.
The default R3 circuits have 15,050 and 22,865 constraints; regenerate old
constraint, setup-time and gas measurements.

From `Mode B`:

```bash
node scripts/circom.js PartialDecryption TallyValidity VoteProofCombined
npm run test:r3
npm run test:r1
```

The R3 test admits real vote proofs before exercising the full decryption
path. It checks malformed/unrelated/replayed partials, altered weights/counts,
count sums both above and below the rule, threshold/phase/one-time guards,
cross-contract replay, zero ballots and BSGS through 100,001. It creates a real
tally proof for count 10,001 and compiles a four-candidate/two-selection
scenario in a temporary directory. Expected witness failures print assertion
errors; the last line must be `Mode B R3 regression tests: PASS`.

`run_all.js localhost` rebuilds, deploys, registers, votes, ends the election,
then aggregates/decrypts/tallies. When running manually, use `npm run end`
before aggregation. Redeploy and register again; old contracts and proofs do
not use the repaired ABI. Tests use an ephemeral chain and in-memory CID
content; live IPFS transport and all measurement scenarios are not covered.

## Scope of verification

DKG/registration is still trusted to provide consistent trustee shares.
The aggregator is trusted to publish the actual sum of accepted ciphertexts.
The supplied aggregation script checks this locally, but the contract does
not verify an aggregation proof. This repair verifies decryption and counts
against frozen totals; it does not establish end-to-end tally verifiability.
