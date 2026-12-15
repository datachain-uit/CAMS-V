"use strict";

// hardhat_metadata does not report the hardfork. Never infer one from the
// chain id, client version or compiler's evmVersion.
async function rpc(method, params = []) {
  const response = await fetch("http://127.0.0.1:8545", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error("RPC HTTP error");
  const result = await response.json();
  if (result.error) throw new Error(`RPC ${method} failed`);
  return result.result;
}

async function getNetworkInfo() {
  const [chainId, clientVersion, block] = await Promise.all([
    rpc("eth_chainId"), rpc("web3_clientVersion"), rpc("eth_getBlockByNumber", ["latest", false]),
  ]);
  let metadata = null;
  try { metadata = await rpc("hardhat_metadata"); } catch (_) {}
  return {
    rpc: "http://127.0.0.1:8545", chainId, clientVersion,
    blockNumber: block?.number ?? null, blockGasLimit: block?.gasLimit ?? null,
    instanceId: metadata?.instanceId ?? null,
    hardfork: "UNKNOWN", hardforkEvidence: "RPC metadata does not expose the active hardfork",
  };
}

if (require.main === module) getNetworkInfo().then(value => {
  process.stdout.write(JSON.stringify(value) + "\n");
}).catch(() => { process.stderr.write("Cannot read localhost RPC metadata\n"); process.exitCode = 1; });
module.exports = { getNetworkInfo };
