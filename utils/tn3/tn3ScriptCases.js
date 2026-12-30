"use strict";

// E3 cases covered by the check scripts of each mode. A script deploys its own
// elections, so one trial is one run of the script. Each script asserts the
// outcome of a case before it prints the PASS line listed here. A missing line
// or a nonzero exit code is a failed check.
const REJECTED = "REJECTED";
const DETECTED = "ACCEPTED_DETECTED"; // accepted, then refused by the trustees
const UNDETECTED = "ACCEPTED_UNDETECTED";

const BALLOT = "scripts/test_r1.js";
const TALLY = "scripts/test_r3.js";
const DIRECT = "test/directSubmission.integration.js";
const COPY = "scripts/test_ballot_copy.js";

const partialDecryption = {
  id: "INVALID_PARTIAL_DECRYPTION",
  outcome: REJECTED,
  lines: ["PASS: per-candidate partials bind PK/C1/D/domain;"],
};
const ballotCopy = (mode, copied, substituted) => [
  {
    id: "BALLOT_COPY_RERANDOMIZED",
    outcome: copied,
    lines: [
      `PASS: case 15a, Mode ${mode}, attack ${copied.split("_")[0]}`,
      '{"case":"15a"',
    ],
  },
  {
    id: "BALLOT_COPY_BY_CID",
    outcome: substituted,
    lines: [
      `PASS: case 15b, Mode ${mode}, attack ${substituted.split("_")[0]}`,
      '{"case":"15b"',
    ],
  },
];

const JOBS = Object.freeze([
  {
    id: "A_BALLOT_CHECKS",
    mode: "A",
    script: BALLOT,
    cases: [
      {
        id: "NULLIFIER_REUSE",
        outcome: REJECTED,
        lines: ["PASS: payload/CID mismatch rejected; valid vote accepted once"],
      },
      {
        id: "INVALID_VOTE_VECTOR",
        outcome: REJECTED,
        lines: ["PASS [3]: circuit rejects [1,1] and [0,0]"],
      },
    ],
  },
  {
    id: "B_BALLOT_CHECKS",
    mode: "B",
    script: BALLOT,
    cases: [
      {
        id: "UNREGISTERED_CREDENTIAL",
        outcome: REJECTED,
        lines: [
          "PASS [1]: proof for self-made root verifies, contract rejects",
          "PASS: invalid proof, modified public signals,",
        ],
      },
      {
        id: "NULLIFIER_REUSE",
        outcome: REJECTED,
        lines: ["PASS: CID check in client; valid proof accepted on-chain once"],
      },
      {
        id: "INVALID_VOTE_VECTOR",
        outcome: REJECTED,
        lines: ["PASS [3]: circuit rejects [1,1] and [0,0]"],
      },
      {
        id: "CROSS_ELECTION_REPLAY",
        outcome: REJECTED,
        lines: ["PASS [2]: changed election hash yields another nullifier"],
      },
    ],
  },
  {
    id: "C_BALLOT_CHECKS",
    mode: "C",
    script: BALLOT,
    cases: [
      {
        id: "NULLIFIER_REUSE",
        outcome: REJECTED,
        lines: ["PASS: threshold enforced; tampering,"],
      },
      {
        id: "INVALID_VOTE_VECTOR",
        outcome: REJECTED,
        lines: ["PASS [3]: circuit rejects scalar alias, invalid bits"],
      },
      {
        id: "CROSS_ELECTION_REPLAY",
        outcome: REJECTED,
        lines: [
          "PASS: threshold enforced; tampering,",
          "PASS [2]: changed election hash creates another nullifier",
        ],
      },
      {
        id: "CID_CHANGED_AFTER_APPROVAL",
        outcome: REJECTED,
        lines: ["PASS: threshold enforced; tampering,"],
      },
      {
        id: "CID_CONTENT_MISMATCH",
        outcome: REJECTED,
        lines: ["PASS: modified signals, invalid proof, payload/CID mismatch"],
      },
    ],
  },
  {
    id: "C_DIRECT_CHECKS",
    mode: "C",
    script: DIRECT,
    // Whichever transaction is mined first records the voter's ballot. The
    // other one is rejected, so the ballot is counted once and is unchanged.
    cases: [
      {
        id: "DIRECT_TX_COPIED",
        outcome: REJECTED,
        lines: ["PASS: real voter proof and "],
      },
    ],
  },
  ...["A", "B", "C"].map((mode) => ({
    id: `${mode}_TALLY_CHECKS`,
    mode,
    script: TALLY,
    cases: [partialDecryption],
  })),
  {
    id: "A_BALLOT_COPY",
    mode: "A",
    script: COPY,
    cases: ballotCopy("A", UNDETECTED, DETECTED),
  },
  {
    id: "B_BALLOT_COPY",
    mode: "B",
    script: COPY,
    cases: ballotCopy("B", REJECTED, DETECTED),
  },
  {
    // Three of the four required approvals come from corrupt trustees.
    id: "C47_BALLOT_COPY",
    mode: "C",
    script: COPY,
    t: 4,
    u: 7,
    cases: ballotCopy("C", REJECTED, REJECTED),
  },
]);

const find = (jobId) => JOBS.find((job) => job.id === jobId);

function evaluate(jobId, trial, { status, output, timedOut }) {
  const lines = output.split(/\r?\n/);
  return find(jobId).cases.map((item) => {
    const found = item.lines.map((start) =>
      lines.find((line) => line.startsWith(start)),
    );
    const passed = status === 0 && !timedOut && found.every(Boolean);
    return {
      trial,
      step: item.id,
      expected: item.outcome,
      observed: passed ? item.outcome : "UNEXPECTED",
      status: passed ? "PASS" : "FAIL",
      detail: passed
        ? found.at(-1)
        : `exit=${status}; timedOut=${Boolean(timedOut)}; missing=${JSON.stringify(
            item.lines.filter((_, i) => !found[i]),
          )}`,
    };
  });
}

module.exports = { JOBS, find, evaluate };
