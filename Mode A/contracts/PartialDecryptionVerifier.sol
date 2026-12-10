// SPDX-License-Identifier: GPL-3.0
/*
    Copyright 2021 0KIMS association.

    This file is generated with [snarkJS](https://github.com/iden3/snarkjs).

    snarkJS is a free software: you can redistribute it and/or modify it
    under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    snarkJS is distributed in the hope that it will be useful, but WITHOUT
    ANY WARRANTY; without even the implied warranty of MERCHANTABILITY
    or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
    License for more details.

    You should have received a copy of the GNU General Public License
    along with snarkJS. If not, see <https://www.gnu.org/licenses/>.
*/

pragma solidity >=0.7.0 <0.9.0;

contract PartialDecryptionVerifier {
    // Scalar field size
    uint256 constant r    = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    // Base field size
    uint256 constant q   = 21888242871839275222246405745257275088696311157297823662689037894645226208583;

    // Verification Key data
    uint256 constant alphax  = 7084157723985339417304055942656038241622191001567731502977231192374548052648;
    uint256 constant alphay  = 13067293191264720198260463368731010879941182821507055984327598641177328405033;
    uint256 constant betax1  = 3853943558703270301716383284373216664201723936371151066377678193298598885297;
    uint256 constant betax2  = 2750124183457138430822271193702970799673600832803655228386899276955645249640;
    uint256 constant betay1  = 15951474330963062187643485150165656525797360425013768062109876198236654054970;
    uint256 constant betay2  = 2019541339734766426167322917006882548341891531568449288807108055408164043643;
    uint256 constant gammax1 = 11559732032986387107991004021392285783925812861821192530917403151452391805634;
    uint256 constant gammax2 = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
    uint256 constant gammay1 = 4082367875863433681332203403145435568316851327593401208105741076214120093531;
    uint256 constant gammay2 = 8495653923123431417604973247489272438418190587263600148770280649306958101930;
    uint256 constant deltax1 = 19398002901568802635209247075968590099466856653633423976803914285488202907351;
    uint256 constant deltax2 = 9454868886516639840055756289924524054784997220739634431641654603696444245936;
    uint256 constant deltay1 = 19431929979675615724508839137717624234982225788362906052783313925222064015831;
    uint256 constant deltay2 = 5729148528407917952977302103831308031162085467866253847547559463178271186459;


    uint256 constant IC0x = 690346489027453546821850084339703763617415455861461891243961070078397459395;
    uint256 constant IC0y = 8323903811783766207607697142330557035742791131954628484782553674709974487300;

    uint256 constant IC1x = 4842200136121683935664702446996844082979893031133392145966297646939648533517;
    uint256 constant IC1y = 4985768493776686084991133345783291794104407230982845366573468363107375734064;

    uint256 constant IC2x = 2820086231569022488695401552084431463189903825667829080979317459069215503481;
    uint256 constant IC2y = 18830839143768772763940177245621063178315630270676410020032785792395170551957;

    uint256 constant IC3x = 19657546774915216112971378691554130232797339332044870238227106159243943900860;
    uint256 constant IC3y = 6230055230086486220406391372680339269521904107895273641955589532453709084931;

    uint256 constant IC4x = 9687995210145762413093104233829129091558505105290831777185801676243149151014;
    uint256 constant IC4y = 15269616363732185058082959534981556472312104093207554835418468423744079851831;

    uint256 constant IC5x = 7252098966274325065423199312668666439736006100357623140713723166487400043525;
    uint256 constant IC5y = 8975266486602629061793335388399854510052508856366606701922232287010915158706;

    uint256 constant IC6x = 4423002911056064029243143267493384586472149146354958832200667429723579038179;
    uint256 constant IC6y = 21112699273060528994410477846574258164708960454021283774808658870279110125387;

    uint256 constant IC7x = 12422956463415501034602212924326792170189526817555250732484130982270884921970;
    uint256 constant IC7y = 11896811286276243925537401695043886075580679570777527775798091982076708817491;

    uint256 constant IC8x = 21060924574501802056747315383686969274877492005196923154766951660641738361800;
    uint256 constant IC8y = 4915107541781701075402277579968607392802732276963028201022322748264108583207;

    uint256 constant IC9x = 9900292238246484520023451063266748265457379945030786849479861048300633574784;
    uint256 constant IC9y = 6220019652513187572919991153829135333813657588008629271010817638980043520214;

    uint256 constant IC10x = 14043006652509784662487473551003503024102980287474279393057274811905887135457;
    uint256 constant IC10y = 3711500274847958805680728771870371718104079496722031913829865071387551916704;

    uint256 constant IC11x = 2406983225268031134094708607744139225260795967526536661529475763339614855680;
    uint256 constant IC11y = 13489088442311953127925942889045278105476055924456345387854322794360126102886;

    uint256 constant IC12x = 14015565072417374431186606567521190388344392471016553988955340909606476269370;
    uint256 constant IC12y = 19037237593452751057250651511030676789576362957494433466190602239371578234783;


    // Memory data
    uint16 constant pVk = 0;
    uint16 constant pPairing = 128;

    uint16 constant pLastMem = 896;

    function verifyProof(uint[2] calldata _pA, uint[2][2] calldata _pB, uint[2] calldata _pC, uint[12] calldata _pubSignals) public view returns (bool) {
        assembly {
            function checkField(v) {
                if iszero(lt(v, r)) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }

            // G1 function to multiply a G1 value(x,y) to value in an address
            function g1_mulAccC(pR, x, y, s) {
                let success
                let mIn := mload(0x40)
                mstore(mIn, x)
                mstore(add(mIn, 32), y)
                mstore(add(mIn, 64), s)

                success := staticcall(sub(gas(), 2000), 7, mIn, 96, mIn, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }

                mstore(add(mIn, 64), mload(pR))
                mstore(add(mIn, 96), mload(add(pR, 32)))

                success := staticcall(sub(gas(), 2000), 6, mIn, 128, pR, 64)

                if iszero(success) {
                    mstore(0, 0)
                    return(0, 0x20)
                }
            }

            function checkPairing(pA, pB, pC, pubSignals, pMem) -> isOk {
                let _pPairing := add(pMem, pPairing)
                let _pVk := add(pMem, pVk)

                mstore(_pVk, IC0x)
                mstore(add(_pVk, 32), IC0y)

                // Compute the linear combination vk_x

                g1_mulAccC(_pVk, IC1x, IC1y, calldataload(add(pubSignals, 0)))

                g1_mulAccC(_pVk, IC2x, IC2y, calldataload(add(pubSignals, 32)))

                g1_mulAccC(_pVk, IC3x, IC3y, calldataload(add(pubSignals, 64)))

                g1_mulAccC(_pVk, IC4x, IC4y, calldataload(add(pubSignals, 96)))

                g1_mulAccC(_pVk, IC5x, IC5y, calldataload(add(pubSignals, 128)))

                g1_mulAccC(_pVk, IC6x, IC6y, calldataload(add(pubSignals, 160)))

                g1_mulAccC(_pVk, IC7x, IC7y, calldataload(add(pubSignals, 192)))

                g1_mulAccC(_pVk, IC8x, IC8y, calldataload(add(pubSignals, 224)))

                g1_mulAccC(_pVk, IC9x, IC9y, calldataload(add(pubSignals, 256)))

                g1_mulAccC(_pVk, IC10x, IC10y, calldataload(add(pubSignals, 288)))

                g1_mulAccC(_pVk, IC11x, IC11y, calldataload(add(pubSignals, 320)))

                g1_mulAccC(_pVk, IC12x, IC12y, calldataload(add(pubSignals, 352)))


                // -A
                mstore(_pPairing, calldataload(pA))
                mstore(add(_pPairing, 32), mod(sub(q, calldataload(add(pA, 32))), q))

                // B
                mstore(add(_pPairing, 64), calldataload(pB))
                mstore(add(_pPairing, 96), calldataload(add(pB, 32)))
                mstore(add(_pPairing, 128), calldataload(add(pB, 64)))
                mstore(add(_pPairing, 160), calldataload(add(pB, 96)))

                // alpha1
                mstore(add(_pPairing, 192), alphax)
                mstore(add(_pPairing, 224), alphay)

                // beta2
                mstore(add(_pPairing, 256), betax1)
                mstore(add(_pPairing, 288), betax2)
                mstore(add(_pPairing, 320), betay1)
                mstore(add(_pPairing, 352), betay2)

                // vk_x
                mstore(add(_pPairing, 384), mload(add(pMem, pVk)))
                mstore(add(_pPairing, 416), mload(add(pMem, add(pVk, 32))))


                // gamma2
                mstore(add(_pPairing, 448), gammax1)
                mstore(add(_pPairing, 480), gammax2)
                mstore(add(_pPairing, 512), gammay1)
                mstore(add(_pPairing, 544), gammay2)

                // C
                mstore(add(_pPairing, 576), calldataload(pC))
                mstore(add(_pPairing, 608), calldataload(add(pC, 32)))

                // delta2
                mstore(add(_pPairing, 640), deltax1)
                mstore(add(_pPairing, 672), deltax2)
                mstore(add(_pPairing, 704), deltay1)
                mstore(add(_pPairing, 736), deltay2)


                let success := staticcall(sub(gas(), 2000), 8, _pPairing, 768, _pPairing, 0x20)

                isOk := and(success, mload(_pPairing))
            }

            let pMem := mload(0x40)
            mstore(0x40, add(pMem, pLastMem))

            // Validate that all evaluations ∈ F

            checkField(calldataload(add(_pubSignals, 0)))

            checkField(calldataload(add(_pubSignals, 32)))

            checkField(calldataload(add(_pubSignals, 64)))

            checkField(calldataload(add(_pubSignals, 96)))

            checkField(calldataload(add(_pubSignals, 128)))

            checkField(calldataload(add(_pubSignals, 160)))

            checkField(calldataload(add(_pubSignals, 192)))

            checkField(calldataload(add(_pubSignals, 224)))

            checkField(calldataload(add(_pubSignals, 256)))

            checkField(calldataload(add(_pubSignals, 288)))

            checkField(calldataload(add(_pubSignals, 320)))

            checkField(calldataload(add(_pubSignals, 352)))


            // Validate all evaluations
            let isValid := checkPairing(_pA, _pB, _pC, _pubSignals, pMem)

            mstore(0, isValid)
             return(0, 0x20)
         }
     }

    function boundPublicSignalCount() external pure returns (uint256) { return 12; }

    function verifyBoundProof(
        uint256[2] calldata a, uint256[2][2] calldata b,
        uint256[2] calldata c, uint256[] calldata signals
    ) external view returns (bool) {
        if (signals.length != 12) return false;
        uint256[12] memory fixedSignals;
        for (uint256 i = 0; i < 12; i++) fixedSignals[i] = signals[i];
        return this.verifyProof(a, b, c, fixedSignals);
    }
}
