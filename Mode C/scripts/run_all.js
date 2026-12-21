const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const {
  readRunOptions,
  reservePipeline,
  updatePipeline,
} = require("../utils/voteRun");

const args = process.argv.slice(2);
const FROM_DEPLOY = args.includes("--from-deploy");
const SECURITY_VALIDATION = args.includes("--e3-security");
const ACCEPTANCE_ONLY = args.includes("--acceptance-only");
const REUSE_CIRCUITS = args.includes("--reuse-circuits");
const E3 = args.includes("--e3");
const NETWORK = args.filter((arg) => !arg.startsWith("--"))[0] || "localhost";

const ROOT_DIR = path.resolve(__dirname, "..");
const BLOCKCHAIN_CONFIG_PATH = path.join(ROOT_DIR, "configs", "blockchain.js");
const DEPLOYMENT_FILE = path.join(ROOT_DIR, "data", "deployments.json");

const CIRCUITS = ["VoteProofCombined", "TallyValidity", "PartialDecryption"];

const SYSTEM_SCRIPTS = [
  "test/register.js",
  "test/vote.js",
  "scripts/prepare_aggregation.js",
  "test/aggregate.js",
  "test/partial.js",
  "test/tally.js",
];

function runCommand(cmd, args, options = {}) {
  const { cwd = ROOT_DIR, env = process.env } = options;

  console.log(`\n$ ${cmd} ${args.join(" ")}`);

  const result = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: "inherit",
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed: ${cmd} ${args.join(" ")}`);
  }
}

function planRun(root, env) {
  const source = fs.readFileSync(path.join(root, "test/vote.js"), "utf8");
  const number = (name) => {
    const match = source.match(
      new RegExp(`const\\s+${name}\\s*=\\s*(\\d+)\\s*;`),
    );
    if (!match) throw new Error(`Cannot read ${name} from test/vote.js`);
    return Number(match[1]);
  };
  const fixture = source.match(/voter_data_for_db_\d+\.json/);
  if (!fixture) throw new Error("Cannot locate the configured voter fixture");
  const data = JSON.parse(
    fs.readFileSync(path.join(root, "data", fixture[0]), "utf8"),
  );
  if (
    !Array.isArray(data) ||
    data.filter((v) => v?.hashed_key != null).length < 2
  )
    throw new Error("Prepare the voter fixture first");
  const config = {
    registeredVoters: data.filter((v) => v?.hashed_key != null).length,
    numCandidates: number("NUM_CANDIDATES"),
    numSelections: number("NUM_SELECTIONS"),
  };
  config.acceptanceThreshold = number("THRESHOLD");
  config.totalTrustees = number("TOTAL_TRUSTEES");
  if (
    config.acceptanceThreshold < 1 ||
    config.acceptanceThreshold > config.totalTrustees
  )
    throw new Error("Invalid THRESHOLD/TOTAL_TRUSTEES");
  config.approvalProfile =
    require("../utils/approvalProfile").readApprovalProfile(
      root,
      config.totalTrustees,
    );
  const options = readRunOptions(env, number("VOTES_TO_SIMULATE"));
  const security = require("../../utils/tn3/tn3Security").readPlan(env, "C");
  if (security) {
    if (config.registeredVoters !== security.n || config.numCandidates !== security.q ||
        config.numSelections !== security.s || options.measuredBallots !== security.measuredAttempts ||
        options.warmupBallots !== 1 || config.acceptanceThreshold !== security.t || config.totalTrustees !== security.u)
      throw new Error("E3 security requires BASE, one valid control and the planned observation count");
    config.securityValidation = security;
  }
  const validation = require("../utils/tn3Validation").readPlan(env, config.acceptanceThreshold, config.totalTrustees);
  if (validation) {
    if (config.registeredVoters !== 1000 || config.numCandidates !== 2 || config.numSelections !== 1 ||
        options.measuredBallots !== validation.measuredAttempts || options.warmupBallots !== 1)
      throw new Error("E3 requires N=1000/q=2/s=1, one NORMAL warm-up and the planned validation attempt count");
    config.validation = validation;
  }
  options.scenarioId ??= `N${config.registeredVoters}_Q${config.numCandidates}_S${config.numSelections}_T${config.acceptanceThreshold}_U${config.totalTrustees}_${config.approvalProfile.scenarioId}`;
  return { config, options };
}

function ensureFileExists(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing file: ${filePath}`);
  }
}

function readDeploymentFile() {
  ensureFileExists(DEPLOYMENT_FILE);

  const deployment = JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8"));

  if (!deployment.votingAddress || !deployment.tallyAddress) {
    throw new Error(
      "deployments.json does not contain votingAddress or tallyAddress.",
    );
  }

  return deployment;
}

function updateBlockchainConfig(votingAddress, tallyAddress) {
  let content = fs.readFileSync(BLOCKCHAIN_CONFIG_PATH, "utf8");

  content = content.replace(
    /const VOTING_ADDRESS = "0x[a-fA-F0-9]{40}";/,
    `const VOTING_ADDRESS = "${votingAddress}";`,
  );

  content = content.replace(
    /const TALLY_VERIFIER_ADDRESS = "0x[a-fA-F0-9]{40}";/,
    `const TALLY_VERIFIER_ADDRESS = "${tallyAddress}";`,
  );

  fs.writeFileSync(BLOCKCHAIN_CONFIG_PATH, content, "utf8");
}

async function main() {
  ensureFileExists(BLOCKCHAIN_CONFIG_PATH);
  const { config, options } = planRun(ROOT_DIR, process.env);
  if (SECURITY_VALIDATION !== Boolean(config.securityValidation))
    throw new Error("Use --e3-security and CAMS_SECURITY_CONFIG together");
  if (E3 !== Boolean(config.validation) || (E3 && !ACCEPTANCE_ONLY))
    throw new Error("E3 requires --e3 --acceptance-only and CAMS_TN3_CONFIG together");
  if (SECURITY_VALIDATION && E3) throw new Error("Select either E3 faults or security validation");
  config.pipelineScope = SECURITY_VALIDATION ? "SECURITY_BOUNDARY_VALIDATION" : ACCEPTANCE_ONLY ? "BALLOT_ACCEPTANCE" : "FULL_ELECTION";
  const reservation = reservePipeline(
    path.join(ROOT_DIR, "data/experiments"),
    options,
    config,
  );
  const env = {
    ...process.env,
    CAMS_EXPERIMENT_ID: options.experimentId,
    CAMS_SCENARIO_ID: options.scenarioId,
    CAMS_RUN_ID: options.runId,
    CAMS_MEASURED_BALLOTS: String(options.measuredBallots),
    CAMS_WARMUP_BALLOTS: String(options.warmupBallots),
    CAMS_PIPELINE_TOKEN: reservation.token,
    CAMS_SETUP_RUN_DIR: reservation.directory,
    CAMS_REUSE_CIRCUITS: REUSE_CIRCUITS ? "1" : "0",
    CAMS_PIPELINE_SCOPE: config.pipelineScope,
  };
  const execute = (cmd, args) => runCommand(cmd, args, { env });
  console.log("Pipeline results: " + require("url").pathToFileURL(reservation.directory).href);
  try {
    if (!FROM_DEPLOY) {
      execute("node", ["scripts/circom.js", ...CIRCUITS]);
    } else {
      updatePipeline(reservation.directory, reservation.token, {
        setup: {
          status: "NOT_MEASURED",
          reason: "--from-deploy: reused artifacts without timing a build",
        },
      });
    }

    console.log(`Network: ${NETWORK}`);

    updatePipeline(reservation.directory, reservation.token, {
      stage: "deploy",
    });
    execute("npx", [
      "hardhat",
      "run",
      "scripts/deploy.js",
      "--network",
      NETWORK,
    ]);

    const deployment = readDeploymentFile();
    updateBlockchainConfig(deployment.votingAddress, deployment.tallyAddress);

    console.log(`Updated blockchain config.`);
    console.log(`VOTING_ADDRESS = ${deployment.votingAddress}`);
    console.log(`TALLY_VERIFIER_ADDRESS = ${deployment.tallyAddress}`);

    updatePipeline(reservation.directory, reservation.token, {
      stage: "prepare_voters",
    });
    execute("node", ["scripts/prepare_voters.js"]);

    const selectedScripts = SECURITY_VALIDATION ? ["test/register.js", "test/tn3_security.js"] : (ACCEPTANCE_ONLY ? SYSTEM_SCRIPTS.slice(0, 2) : SYSTEM_SCRIPTS);
    for (const script of selectedScripts) {
      if (script === "scripts/prepare_aggregation.js") {
        updatePipeline(reservation.directory, reservation.token, {
          stage: "end_election",
        });
        execute("npx", [
          "hardhat",
          "run",
          "scripts/end_election.js",
          "--network",
          NETWORK,
        ]);
      }
      updatePipeline(reservation.directory, reservation.token, {
        stage: script,
        ready: script === "test/vote.js" || script === "test/tn3_security.js",
      });
      execute("npx", ["hardhat", "run", script, "--network", NETWORK]);
    }
    if (ACCEPTANCE_ONLY || SECURITY_VALIDATION) {
      updatePipeline(reservation.directory, reservation.token, { stage: "end_election" });
      execute("npx", ["hardhat", "run", "scripts/end_election.js", "--network", NETWORK]);
      console.log("Acceptance-only: aggregation, partial decryption and tally were not run.");
    }
    updatePipeline(reservation.directory, reservation.token, {
      stage: "finished",
      finished: true,
    });
    console.log("\nAll steps completed.");
    console.log("Results saved: " + require("url").pathToFileURL(reservation.directory).href);
  } catch (error) {
    updatePipeline(reservation.directory, reservation.token, {
      error: error.message,
    });
    console.error("Partial results retained: " + reservation.directory);
    throw error;
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("\nRun all failed:");
    console.error(error.message || error);
    process.exit(1);
  });
}

module.exports = { main, planRun };
