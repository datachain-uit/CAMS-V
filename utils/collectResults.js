#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_DESTINATION = path.join(ROOT, "data", "results");
const EXPERIMENTS = ["E1", "E2", "E3", "E4", "E5"];
const MAP = {
  E1: "E1",
  E2: "E2",
  E3: "E3",
  E3_SECURITY: "E3",
  E3_DIRECT: "E3",
  TN1: "E1",
  TN2: "E2",
  TN3: "E3",
  TN3_SECURITY: "E3",
};
const SENSITIVE =
  /^(?:.*private.?key.*|.*secret.?key.*|.*credential.?secret.*|.*mnemonic.*|.*password.*|.*api.?key.*|.*token.*|.*authorization.*)$/i;
const URL = /https?:\/\/[^\s"<>,]+/g;

function cleanString(s) {
  return s.replace(URL, "[redacted URL]");
}
function clean(value) {
  if (typeof value === "string") return cleanString(value);
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        SENSITIVE.test(k) ? "[redacted]" : clean(v),
      ]),
    );
  return value;
}
function read(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(clean(value), null, 2) + "\n");
}
function copyJson(input, output) {
  if (!fs.existsSync(input)) return false;
  writeJson(output, read(input));
  return true;
}
function copyCsv(input, output) {
  if (!fs.existsSync(input)) return false;
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, cleanString(fs.readFileSync(input, "utf8")));
  return true;
}
function fileHash(file) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}
function safeName(value) {
  const s = String(value ?? "unknown");
  if (!/^[A-Za-z0-9_.-]+$/.test(s) || s === "." || s === "..")
    throw new Error(`Invalid result identifier: ${s}`);
  return s;
}
function runFolder(base, parts, session) {
  const dir = path.join(base, "runs", ...parts.map(safeName));
  const name = `S${String(session).padStart(2, "0")}`;
  let result = path.join(dir, name),
    duplicate = 1;
  while (fs.existsSync(result))
    result = path.join(dir, `${name}_${++duplicate}`);
  return result;
}
function tagsFor(commit, root = ROOT) {
  if (!commit || !/^[a-f\d]{7,64}$/i.test(commit)) return [];
  try {
    return execFileSync("git", ["tag", "--points-at", commit], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .trim()
      .split("\n")
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}
function under(base, relative) {
  const result = path.resolve(base, relative);
  if (!result.startsWith(path.resolve(base) + path.sep))
    throw new Error(`Invalid path in result record: ${relative}`);
  return result;
}
function recordedStatus(jobs) {
  const statuses = jobs.map((j) => j.status);
  return {
    completed: statuses.filter((s) => s === "COMPLETED").length,
    failed: statuses.filter((s) =>
      ["FAILED", "ERROR", "INTERRUPTED"].includes(s),
    ).length,
    pending: statuses.filter(
      (s) => !["COMPLETED", "FAILED", "ERROR", "INTERRUPTED"].includes(s),
    ).length,
  };
}
function copyRun(dir, output, expectedHash) {
  if (!fs.existsSync(path.join(dir, "run.json"))) return { present: false };
  const input = path.join(dir, "run.json");
  const actual = fileHash(input);
  copyJson(input, path.join(output, "run.json"));
  for (const name of [
    "ballots.csv",
    "validation.csv",
    "batches.csv",
    "circuit_setup_metrics.csv",
    "circuit_setup_reused_metrics.csv",
  ])
    copyCsv(path.join(dir, name), path.join(output, name));
  return {
    present: true,
    missingFiles: fs.existsSync(path.join(dir, "ballots.csv"))
      ? []
      : ["ballots.csv"],
    originalManifestSha256: actual,
    recordedManifestSha256: expectedHash || null,
    integrity: expectedHash
      ? actual === expectedHash
        ? "MATCH"
        : "MISMATCH"
      : "NOT_RECORDED",
    observed: read(input),
  };
}
function detect(dir) {
  if (
    fs.existsSync(path.join(dir, "plan.json")) &&
    fs.existsSync(path.join(dir, "outcomes.json"))
  )
    return "hardhat";
  if (
    fs.existsSync(path.join(dir, "outcomes.json")) &&
    fs.existsSync(path.join(dir, "source.json"))
  )
    return "sepolia";
  if (fs.existsSync(path.join(dir, "batch.json"))) return "baseline";
  throw new Error(`Unrecognized batch: ${dir}`);
}
function plannedFor(plan, exp) {
  return (plan.jobs || []).filter((j) => MAP[j.experimentId] === exp).length;
}
function prepare(dir, kind) {
  if (kind === "hardhat") {
    const plan = read(path.join(dir, "plan.json"));
    const outcomes = read(path.join(dir, "outcomes.json"));
    if (!Array.isArray(outcomes)) throw new Error("Invalid Hardhat outcomes");
    const experiments = [
      ...new Set(
        [
          ...(plan.jobs || []).map((j) => MAP[j.experimentId]),
          ...outcomes.map((j) => MAP[j.experimentId]),
        ].filter(Boolean),
      ),
    ];
    return {
      id: safeName(plan.batchId || path.basename(dir)),
      plan,
      outcomes,
      experiments,
    };
  }
  if (kind === "sepolia") {
    const data = read(path.join(dir, "outcomes.json"));
    return {
      id: safeName(data.id || path.basename(dir)),
      data,
      outcomes: data.outcomes || [],
      experiments: ["E4"],
    };
  }
  const data = read(path.join(dir, "batch.json"));
  return {
    id: safeName(data.batchId || path.basename(dir)),
    data,
    outcomes: data.jobs || [],
    experiments: ["E5"],
  };
}
function collect(source, options = {}) {
  const dir = path.resolve(source),
    destRoot = path.resolve(options.destination || DEFAULT_DESTINATION),
    repositoryRoot = path.resolve(options.repositoryRoot || ROOT);
  const kind = detect(dir),
    info = prepare(dir, kind),
    made = [],
    skipped = [];
  for (const exp of info.experiments) {
    const jobs =
      kind === "hardhat"
        ? info.outcomes.filter((o) => MAP[o.experimentId] === exp)
        : info.outcomes;
    const counts = recordedStatus(jobs);
    const planned =
      kind === "hardhat"
        ? plannedFor(info.plan, exp)
        : kind === "sepolia"
          ? (info.data.options?.sessions || 0) *
            (info.data.options?.modes || []).length
          : jobs.length;
    const terminal =
      kind === "hardhat"
        ? /^\[[^\]]+\] FINISHED:/m.test(
            fs.existsSync(path.join(dir, "batch.log"))
              ? fs.readFileSync(path.join(dir, "batch.log"), "utf8")
              : "",
          )
        : kind === "baseline"
          ? ["COMPLETED", "FAILED", "INTERRUPTED"].includes(info.data.status)
          : jobs.length >= planned || jobs.some((j) => j.status === "FAILED");
    const partial = !terminal;
    if (partial && !options.includeIncomplete) {
      skipped.push(`${exp}/${info.id}: still running or incomplete`);
      continue;
    }
    const label = info.id + (partial ? "_INCOMPLETE" : "");
    const target = path.join(destRoot, exp, label);
    if (fs.existsSync(target)) {
      skipped.push(`${exp}/${label}: already collected`);
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const staging = fs.mkdtempSync(path.join(destRoot, exp, ".collect-"));
    try {
      const manifest = {
        schemaVersion: 1,
        experiment: exp,
        batchId: info.id,
        originalKind: kind,
        status: partial
          ? "INCOMPLETE_OR_RUNNING"
          : counts.failed
            ? "FAILED"
            : counts.pending || counts.completed < planned
              ? "PARTIAL"
              : "COMPLETED",
        plannedJobs: planned,
        completedJobs: counts.completed,
        failedJobs: counts.failed,
        pendingJobs: Math.max(counts.pending, planned - jobs.length),
        collectedAt: new Date().toISOString(),
        originalDirectory: dir,
        commit:
          kind === "hardhat"
            ? info.plan.git?.commit
            : kind === "sepolia"
              ? info.data.git?.commit
              : info.data.git?.commit,
        dirty:
          kind === "hardhat"
            ? info.plan.git?.dirty
            : kind === "sepolia"
              ? info.data.git?.dirty
              : info.data.git?.dirty,
        note: "Existing results copied for review. Check run.json for individual provenance and measurement scope. Credentials, private files, runtime workspaces, binary proving artifacts and raw logs are excluded. Sensitive fields and credential-bearing URLs are redacted.",
        runs: [],
      };
      const networkFile = path.join(dir, "network.json");
      manifest.network =
        kind === "hardhat"
          ? fs.existsSync(networkFile)
            ? read(networkFile)
            : info.plan.network || null
          : info.data.network ||
            (kind === "sepolia"
              ? { name: "sepolia", hardfork: "UNKNOWN" }
              : null);
      if (kind === "hardhat") {
        const scoped = (info.plan.jobs || []).filter(
          (job) => MAP[job.experimentId] === exp,
        );
        manifest.scenarios = [
          ...new Set(scoped.map((job) => job.scenario?.id).filter(Boolean)),
        ];
        manifest.registered = [
          ...new Set(
            scoped.map((job) => job.scenario?.n).filter((x) => x != null),
          ),
        ];
        manifest.measuredPerRun = [
          ...new Set(
            scoped.map((job) => job.measuredBallots).filter((x) => x != null),
          ),
        ];
        manifest.sessions = [
          ...new Set(scoped.map((job) => job.session).filter((x) => x != null)),
        ].length;
      } else {
        manifest.scenarios = kind === "sepolia" ? ["BASE"] : [];
        manifest.registered =
          kind === "sepolia"
            ? [1000]
            : info.data.options?.registered == null
              ? []
              : [info.data.options.registered];
        manifest.measuredPerRun =
          info.data.options?.ballots == null ? [] : [info.data.options.ballots];
        manifest.sessions = info.data.options?.sessions ?? null;
      }
      manifest.gitTagsAtCollection = tagsFor(manifest.commit, repositoryRoot);
      if (kind === "hardhat") {
        writeJson(path.join(staging, "plan.json"), {
          ...info.plan,
          collectionNote: `Filtered to ${exp}. The original batch may contain other experiments.`,
          originalTotalJobs: info.plan.totalJobs,
          totalJobs: planned,
          jobs: (info.plan.jobs || []).filter(
            (job) => MAP[job.experimentId] === exp,
          ),
        });
        writeJson(path.join(staging, "outcomes.json"), jobs);
        copyJson(
          path.join(dir, "source.json"),
          path.join(staging, "source.json"),
        );
        copyJson(
          path.join(dir, "network.json"),
          path.join(staging, "network.json"),
        );
        copyJson(
          path.join(dir, "blocks.json"),
          path.join(staging, "blocks.json"),
        );
        for (const name of exp === "E3"
          ? [
              "e3_summary.csv",
              "e3_security_summary.csv",
              "e3_direct_summary.csv",
              "tn3_summary.csv",
              "tn3_security_summary.csv",
            ]
          : exp === "E1"
            ? ["e1_summary.csv", "tn1_summary.csv"]
            : ["e2_summary.csv", "tn2_summary.csv"])
          copyCsv(path.join(dir, name), path.join(staging, name));
        const evidence = path.join(
          repositoryRoot,
          "data/exports",
          path.basename(path.dirname(dir)),
          info.id,
          "NETWORK_EVIDENCE.md",
        );
        if (fs.existsSync(evidence))
          fs.copyFileSync(evidence, path.join(staging, "network_evidence.md"));
        for (const o of jobs) {
          if (!o.manifestPath) {
            manifest.runs.push({
              scenario: o.scenario,
              mode: o.mode,
              session: o.session,
              runId: o.runId,
              status: o.status,
              filesPresent: false,
            });
            continue;
          }
          const runPath = under(repositoryRoot, o.manifestPath),
            output = runFolder(staging, [o.scenario, o.mode], o.session);
          const result = copyRun(
            path.dirname(runPath),
            output,
            o.manifestSha256,
          );
          manifest.runs.push({
            scenario: o.scenario,
            mode: o.mode,
            session: o.session,
            runId: o.runId,
            status: o.status,
            filesPresent: result.present,
            missingFiles: result.missingFiles,
            originalManifestSha256: result.originalManifestSha256,
            recordedManifestSha256: result.recordedManifestSha256,
            integrity: result.integrity,
          });
        }
      } else if (kind === "sepolia") {
        const runRows = [];
        copyJson(
          path.join(dir, "outcomes.json"),
          path.join(staging, "outcomes.json"),
        );
        copyJson(
          path.join(dir, "source.json"),
          path.join(staging, "source.json"),
        );
        for (const o of jobs) {
          if (!o.results) {
            manifest.runs.push({
              mode: o.mode,
              session: o.session,
              runId: o.runId,
              status: o.status,
              filesPresent: false,
            });
            runRows.push({
              mode: o.mode,
              session: o.session,
              runId: o.runId,
              status: o.status,
            });
            continue;
          }
          const result = copyRun(
            under(dir, o.results),
            runFolder(staging, [o.mode], o.session),
          );
          manifest.runs.push({
            mode: o.mode,
            session: o.session,
            runId: o.runId,
            status: o.status,
            filesPresent: result.present,
            missingFiles: result.missingFiles,
            originalManifestSha256: result.originalManifestSha256,
          });
          const s = result.observed?.summary || {};
          const timings = s.timingsMs || {};
          runRows.push({
            mode: o.mode,
            session: o.session,
            runId: o.runId,
            status: o.status,
            measuredAttempts: s.measuredAttempts,
            measuredAccepted: s.measuredAccepted,
            gasMean: s.gasUsed?.measured?.mean,
            oalMeanMs: timings.endToEndMs?.mean,
            oalMedianMs: timings.endToEndMs?.median,
            oalP95Ms: timings.endToEndMs?.p95,
            prepareMeanMs: timings.prepareMs?.mean,
            uploadMeanMs: timings.uploadMs?.mean,
            preacceptMeanMs: timings.preacceptMs?.mean,
            submitToReceiptMeanMs: timings.submitToReceiptMs?.mean,
          });
        }
        const runColumns = [
          "mode",
          "session",
          "runId",
          "status",
          "measuredAttempts",
          "measuredAccepted",
          "gasMean",
          "oalMeanMs",
          "oalMedianMs",
          "oalP95Ms",
          "prepareMeanMs",
          "uploadMeanMs",
          "preacceptMeanMs",
          "submitToReceiptMeanMs",
        ];
        fs.writeFileSync(
          path.join(staging, "runs.csv"),
          [runColumns, ...runRows.map((r) => runColumns.map((k) => r[k]))]
            .map((r) => r.map(csv).join(","))
            .join("\n") + "\n",
        );
        const summaryColumns = [
          "mode",
          "completedRunsWithMetrics",
          "measuredAccepted",
          "gasMeanOfRunMeans",
          "gasSdOfRunMeans",
          "oalMeanOfRunMeansMs",
          "oalSdOfRunMeansMs",
          "oalMeanOfRunMediansMs",
          "oalMeanOfRunP95Ms",
        ];
        const avg = (values) =>
          values.reduce((a, b) => a + b, 0) / values.length;
        const sd = (values) =>
          values.length > 1
            ? Math.sqrt(
                values.reduce((s, v) => s + (v - avg(values)) ** 2, 0) /
                  (values.length - 1),
              )
            : null;
        const summaryRows = [...new Set(runRows.map((r) => r.mode))]
          .sort()
          .map((mode) => {
            const selected = runRows.filter(
              (r) =>
                r.mode === mode &&
                r.status === "COMPLETED" &&
                r.measuredAccepted === r.measuredAttempts &&
                Number.isFinite(r.gasMean) &&
                Number.isFinite(r.oalMeanMs),
            );
            const gas = selected.map((r) => r.gasMean),
              oal = selected.map((r) => r.oalMeanMs);
            return [
              mode,
              selected.length,
              selected.reduce((n, r) => n + r.measuredAccepted, 0),
              gas.length ? avg(gas) : null,
              sd(gas),
              oal.length ? avg(oal) : null,
              sd(oal),
              selected.length && selected.every((r) => Number.isFinite(r.oalMedianMs))
                ? avg(selected.map((r) => r.oalMedianMs)) : null,
              selected.length && selected.every((r) => Number.isFinite(r.oalP95Ms))
                ? avg(selected.map((r) => r.oalP95Ms)) : null,
            ];
          });
        fs.writeFileSync(
          path.join(staging, "summary.csv"),
          [summaryColumns, ...summaryRows]
            .map((r) => r.map(csv).join(","))
            .join("\n") + "\n",
        );
      } else {
        copyJson(
          path.join(dir, "batch.json"),
          path.join(staging, "batch_original.json"),
        );
        for (const name of ["summary.csv", "runs.csv"])
          copyCsv(path.join(dir, name), path.join(staging, name));
        for (const o of jobs) {
          const original = path.join(
            dir,
            safeName(o.system),
            safeName(o.runId),
          );
          const result = copyRun(
            original,
            runFolder(staging, [o.system], o.session),
          );
          manifest.runs.push({
            system: o.system,
            session: o.session,
            runId: o.runId,
            status: o.status,
            filesPresent: result.present,
            missingFiles: result.missingFiles,
            originalManifestSha256: result.originalManifestSha256,
            sourceGit: result.observed?.sourceGit || null,
          });
        }
      }
      manifest.missingRuns = manifest.runs.filter(
        (r) => !r.filesPresent,
      ).length;
      manifest.mismatchedRuns = manifest.runs.filter(
        (r) => r.integrity === "MISMATCH",
      ).length;
      manifest.runsMissingBallots = manifest.runs.filter((r) =>
        r.missingFiles?.includes("ballots.csv"),
      ).length;
      if (kind === "baseline") {
        const sources = manifest.runs.map((run) => run.sourceGit);
        manifest.sourceDirty = sources.some((source) => source?.dirty === true)
          ? true
          : sources.every((source) => source?.dirty === false)
            ? false
            : null;
        manifest.sourceCommits = [
          ...new Set(sources.map((source) => source?.commit).filter(Boolean)),
        ];
      }
      if (kind === "baseline" && !manifest.commit)
        manifest.provenanceNote =
          "No CAMS-V batch commit was recorded. Source commits/dirty flags, when available, are listed per run. Do not infer a tag for historical baseline data.";
      writeJson(path.join(staging, "batch.json"), manifest);
      fs.renameSync(staging, target);
      made.push(target);
    } catch (e) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw e;
    }
  }
  refresh(destRoot);
  return { made, skipped };
}
function csv(v) {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}
function refresh(dest = DEFAULT_DESTINATION) {
  fs.mkdirSync(dest, { recursive: true });
  const lines = [
    [
      "experiment",
      "batch_id",
      "status",
      "scenarios",
      "registered",
      "measured_per_run",
      "sessions",
      "planned_jobs",
      "completed_jobs",
      "failed_jobs",
      "missing_runs",
      "mismatched_runs",
      "runs_missing_ballots",
      "commit",
      "dirty",
      "baseline_source_dirty",
      "hardfork",
      "git_tags_current",
      "collected_at",
      "folder",
    ]
      .map(csv)
      .join(","),
  ];
  for (const e of EXPERIMENTS) {
    const dir = path.join(dest, e);
    fs.mkdirSync(dir, { recursive: true });
    for (const entry of fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((x) => x.isDirectory() && !x.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const f = path.join(dir, entry.name, "batch.json");
      if (!fs.existsSync(f)) continue;
      const b = read(f);
      lines.push(
        [
          e,
          b.batchId,
          b.status,
          (b.scenarios || []).join("|"),
          (b.registered || []).join("|"),
          (b.measuredPerRun || []).join("|"),
          b.sessions,
          b.plannedJobs,
          b.completedJobs,
          b.failedJobs,
          b.missingRuns,
          b.mismatchedRuns ?? "",
          b.runsMissingBallots ?? "",
          b.commit,
          b.dirty,
          b.sourceDirty,
          b.network?.hardfork ?? "UNKNOWN",
          tagsFor(b.commit).join("|"),
          b.collectedAt,
          `${e}/${entry.name}`,
        ]
          .map(csv)
          .join(","),
      );
    }
  }
  const tmp = path.join(
    dest,
    `.INDEX-${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`,
  );
  fs.writeFileSync(tmp, lines.join("\n") + "\n");
  fs.renameSync(tmp, path.join(dest, "INDEX.csv"));
  const readme = `# CAMS-V Experiment Results

- E1: comparison of the three modes on Hardhat
- E2: Mode C threshold configurations
- E3: validation scenarios
- E4: Sepolia
- E5: baseline comparisons

Start with INDEX.csv, select an experiment and batch, then open batch.json and runs. Batches retain their own identifiers, status, ballot counts, sessions, and provenance. INCOMPLETE_OR_RUNNING indicates an unfinished snapshot or an active run. FAILED/PARTIAL indicates failed or incomplete jobs. Results from different batches or source versions are not automatically combined. E3 records scenario checks rather than performance samples, except e3_direct_summary.csv, which reports the gas and OAL of ballots submitted directly by the voter in Mode C. A dirty batch used uncommitted changes.

The hardfork column records the value available for each batch. UNKNOWN means it was not determined. circuit_setup_reused_metrics.csv refers to an earlier circuit build, not a new build for each run. E4 includes runs.csv and summary.csv, with summaries calculated from completed runs with sufficient data.

git_tags_current in INDEX.csv lists local tags at index creation. gitTagsAtCollection in batch.json records tags at collection. Run node utils/collectResults.js index to refresh the index after creating a tag. Check the measured commit before associating a tag with older results. Some older baseline runs record commit and dirty status only in individual runs or lack commit information.

This review copy excludes credentials, private keys, raw logs, proving artifacts, and runtime workspaces. Sensitive fields and URLs may be redacted. Manifest hashes in batch.json refer to original files, so shared JSON or CSV files may differ after redaction. Original data is unchanged. source.json lists hashes and is not a complete source snapshot.
`;
  fs.writeFileSync(path.join(dest, "README.md"), readme);
}
if (require.main === module) {
  try {
    const [command, ...args] = process.argv.slice(2);
    if (command === "index") {
      refresh();
      console.log("Updated", DEFAULT_DESTINATION);
    } else if (command === "add" && args[0]) {
      const r = collect(args[0], {
        includeIncomplete: args.includes("--include-incomplete"),
      });
      for (const p of r.made) console.log("Collected:", p);
      for (const s of r.skipped) console.log("Skipped:", s);
    } else
      throw Error(
        "Usage: node utils/collectResults.js add <batch-folder> [--include-incomplete] | index",
      );
  } catch (e) {
    console.error("Result collection failed:", e.message);
    process.exitCode = 1;
  }
}
module.exports = { collect, refresh, clean, detect, prepare };
