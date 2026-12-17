// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.0;

contract bigModExp {
    function BigModExp(
        bytes32 base,
        bytes32 exponent,
        bytes32 modulus
    ) internal returns (bytes32 result) {
        assembly {

            let memPtr := mload(0x40)

            mstore(memPtr, 0x20)
            mstore(add(memPtr, 0x20), 0x20)
            mstore(add(memPtr, 0x40), 0x20)

            mstore(add(memPtr, 0x60), base)
            mstore(add(memPtr, 0x80), exponent)
            mstore(add(memPtr, 0xa0), modulus)

            let success := call(gas(), 0x05, 0x0, memPtr, 0xc0, memPtr, 0x20)
            switch success
            case 0 {
                revert(0x0, 0x0)
            }
            default {
                result := mload(memPtr)
            }
        }
    }
}
