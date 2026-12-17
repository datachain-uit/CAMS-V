const NodeRSA = require("node-rsa");
const bigInt = require("big-integer");

function generateRSAKeyPair() {
  const key = new NodeRSA({ b: 2048 });
  const privateKey = key.exportKey("private");
  const publicKey = key.exportKey("public");
  return { privateKey, publicKey };
}

function generateRandomNumber(range) {
  return Math.floor(Math.random() * range);
}

function encryptMessage(publicKey, message) {
  const key = new NodeRSA();
  key.importKey(publicKey, "public");
  return key.encrypt(message.toString(), "base64");
}

function decryptMessage(privateKey, encryptedMessage) {
  const key = new NodeRSA();
  key.importKey(privateKey, "private");
  return key.decrypt(encryptedMessage, "utf8");
}

function getRandomBallot(candidates) {
  const vote = generateRandomNumber(candidates) + 1;
  const randomness = generateRandomNumber(Number.MAX_SAFE_INTEGER);

  // Calculate 100 * randomness + vote using big-integer
  const bigRandomness = bigInt(randomness.toString());
  const ballot = bigRandomness.multiply(candidates + 1).add(vote);
  return [ballot, vote];
}

function decryptAllBallots(encryptedBallots, privateKey, candidates) {
  const decryptedBallots = [];
  for (const encryptedBallot of encryptedBallots) {
    try {
      const decryptedBallot = decryptMessage(privateKey, encryptedBallot);
      decryptedBallots.push(
        Number(bigInt(decryptedBallot).mod(candidates + 1)),
      );
    } catch (error) {
      console.error("Error decrypting ballot:", error);
    }
  }

  return decryptedBallots;
}

function calcVoteCount(ballots) {
  const uniqueValueCounts = {};

  ballots.forEach((value) => {
    if (uniqueValueCounts[value]) {
      uniqueValueCounts[value]++;
    } else {
      uniqueValueCounts[value] = 1;
    }
  });

  return uniqueValueCounts;
}

const ethToUsdRate = 1588.01;

function convertGasToUsd(gasCostGwei) {
  const gasCostEth = gasCostGwei / 1e9;
  const gasCostUsd = gasCostEth * ethToUsdRate;
  return gasCostUsd;
}
module.exports = {
  generateRSAKeyPair,
  getRandomBallot,
  decryptAllBallots,
  encryptMessage,
  calcVoteCount,
  convertGasToUsd,
};
