"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { buildBabyjub } = require("circomlibjs");
const { getContract } = require("../configs/blockchain");
const { readTotals, prove } = require("../utils/tally");
const { assertPublishedTotals } = require("../utils/aggregation");
const { fetchBallotFromIPFS } = require("../utils/ipfs");

const DKG_PATH = path.join(__dirname, "../data/dkgKeys");
const TOTAL_TRUSTEES = 7;
const THRESHOLD = 4;
const RUN_CONFIG = Array.from({ length: TOTAL_TRUSTEES }, (_, i) => ({
  index: i + 1,
  keyFile: `Trustee_${i + 1}.json`,
  name: `Trustee ${i + 1}`,
}));

async function main() {
  const babyjub = await buildBabyjub();
  const { F } = babyjub;
  const { votingContract: reader } = await getContract(0);
  if (
    Number(await reader.decryptionThreshold()) !== THRESHOLD ||
    Number(await reader.trusteeCount()) !== TOTAL_TRUSTEES
  )
    throw new Error("Prepared trustee configuration differs from election");
  for (const trustee of RUN_CONFIG) {
    if (Number(await reader.thresholdCount()) >= THRESHOLD) break;
    if (!fs.existsSync(path.join(DKG_PATH, trustee.keyFile))) continue;
    const started = performance.now();
    const { votingContract, signer } = await getContract(trustee.index);
    if (await reader.hasPublished(signer.address)) {
      console.log(`${trustee.name}: partial already submitted`);
      continue;
    }
    // Repeat independently for each trustee, before reading its secret share.
    const { context, C1, C2 } = await readTotals(votingContract);
    const checked = await assertPublishedTotals(votingContract, C1, C2, fetchBallotFromIPFS);
    console.log(`${trustee.name}: totals match ${checked.validVotes} accepted ballots`);
    const key = JSON.parse(
      fs.readFileSync(path.join(DKG_PATH, trustee.keyFile), "utf8"),
    );
    const share = BigInt(key.share);
    const pk = babyjub
      .mulPointEscalar(babyjub.Base8, share)
      .map((v) => F.toObject(v).toString());
    const official = Array.from(
      await reader.trusteePublicKeys(signer.address),
      String,
    );
    if (pk.some((v, i) => v !== official[i]))
      throw new Error("Local share does not match registered trustee key");
    const D = C1.map((p) =>
      babyjub
        .mulPointEscalar(
          p.map((v) => F.e(v)),
          share,
        )
        .map((v) => F.toObject(v).toString()),
    );
    const result = await prove("PartialDecryption", {
      context,
      PKx: pk[0],
      PKy: pk[1],
      s_i: String(share),
      C1x: C1.map((p) => p[0]),
      C1y: C1.map((p) => p[1]),
      Dx: D.map((p) => p[0]),
      Dy: D.map((p) => p[1]),
    });
    const receipt = await (
      await votingContract.submitPartialDecryption(
        ...result.args,
        result.binding,
        D,
      )
    ).wait();
    console.log(
      `${trustee.name}: verified and published atomically; gas=${
        receipt.gasUsed
      }; time=${(performance.now() - started).toFixed(2)} ms`,
    );
  }
  const published = await reader.thresholdCount();
  if (Number(published) < THRESHOLD) throw new Error("Not enough local trustee shares to reach threshold");
  console.log(`Threshold count: ${published}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Partial decryption failed:", error);
    process.exit(1);
  });
