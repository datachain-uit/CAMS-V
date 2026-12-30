# CAMS-V Experiment Results

- E1: comparison of the three modes on Hardhat
- E2: Mode C threshold configurations
- E3: validation scenarios
- E4: Sepolia
- E5: baseline comparisons

Start with INDEX.csv, select an experiment and batch, then open batch.json and runs. Batches retain their own identifiers, status, ballot counts, sessions, and provenance. INCOMPLETE_OR_RUNNING indicates an unfinished snapshot or an active run. FAILED/PARTIAL indicates failed or incomplete jobs. Results from different batches or source versions are not automatically combined. E3 records scenario checks rather than performance samples, except e3_direct_summary.csv, which reports the gas and OAL of ballots submitted directly by the voter in Mode C. A dirty batch used uncommitted changes.

The hardfork column records the value available for each batch. UNKNOWN means it was not determined. circuit_setup_reused_metrics.csv refers to an earlier circuit build, not a new build for each run. E4 includes runs.csv and summary.csv, with summaries calculated from completed runs with sufficient data.

git_tags_current in INDEX.csv lists local tags at index creation. gitTagsAtCollection in batch.json records tags at collection. Run node utils/collectResults.js index to refresh the index after creating a tag. Check the measured commit before associating a tag with older results. Some older baseline runs record commit and dirty status only in individual runs or lack commit information.

This review copy excludes credentials, private keys, raw logs, proving artifacts, and runtime workspaces. Sensitive fields and URLs may be redacted. Manifest hashes in batch.json refer to original files, so shared JSON or CSV files may differ after redaction. Original data is unchanged. source.json lists hashes and is not a complete source snapshot.
