#!/usr/bin/env bash

# mkdir -p keys
# mkdir -p build
# curl -O https://hermez.s3-eu-west-1.amazonaws.com/powersOfTau28_hez_final_15.ptau #-P ./keys
# # circom node_modules/zk-merkle-tree/circuits/Verifier.circom --wasm --r1cs -o ./build
# cp powersOfTau28_hez_final_15.ptau keys/powersOfTau28_hez_final_15.ptau
# cp node_modules/zk-merkle-tree/dist/Verifier.r1cs build/Verifier.r1cs
# npx snarkjs groth16 setup build/Verifier.r1cs keys/powersOfTau28_hez_final_15.ptau keys/Verifier.zkey
# npx snarkjs zkey export solidityverifier keys/Verifier.zkey contracts/Verifier.sol
# sed -i -e 's/pragma solidity \^0.6.11/pragma solidity 0.8.20/g' contracts/Verifier.sol
# cp keys/Verifier.zkey static/verifier.zkey


# # 16240094928889970663269183000181277436706775679203686981879557915755378059425 vote commitment

#!/usr/bin/env bash
set -e

mkdir -p keys
mkdir -p build
mkdir -p contracts
mkdir -p static

echo "[1] Download ptau..."
# wget -O keys/powersOfTau28_hez_final_15.ptau \
# https://storage.googleapis.com/zkevm/ptau/powersOfTau28_hez_final_15.ptau

echo "[2] Compile circom..."
# npx circom node_modules/zk-merkle-tree/circuits/Verifier.circom \
#   --r1cs --wasm --sym \
#   -o build
cp node_modules/zk-merkle-tree/dist/Verifier.r1cs build/Verifier.r1cs
# circom node_modules/zk-merkle-tree/circuits/Verifier.circom \
#   --r1cs --wasm --sym \
#   -o build \
#   -l node_modules \
#   -l node_modules/zk-merkle-tree/circuits \
#   -l node_modules/circomlib/circuits

echo "[3] Groth16 setup..."
npx snarkjs groth16 setup \
  build/Verifier.r1cs \
  keys/powersOfTau28_hez_final_15.ptau \
  keys/Verifier.zkey

echo "[4] Export Solidity verifier..."
npx snarkjs zkey export solidityverifier \
  keys/Verifier.zkey \
  contracts/Verifier.sol

echo "[5] Update Solidity version..."
sed -i 's/pragma solidity \^0.6.11/pragma solidity 0.8.20/' contracts/Verifier.sol

echo "[6] Copy zkey..."
cp keys/Verifier.zkey static/verifier.zkey

echo "✅ DONE"