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
    uint256 constant alphax  = 20491192805390485299153009773594534940189261866228447918068658471970481763042;
    uint256 constant alphay  = 9383485363053290200918347156157836566562967994039712273449902621266178545958;
    uint256 constant betax1  = 4252822878758300859123897981450591353533073413197771768651442665752259397132;
    uint256 constant betax2  = 6375614351688725206403948262868962793625744043794305715222011528459656738731;
    uint256 constant betay1  = 21847035105528745403288232691147584728191162732299865338377159692350059136679;
    uint256 constant betay2  = 10505242626370262277552901082094356697409835680220590971873171140371331206856;
    uint256 constant gammax1 = 11559732032986387107991004021392285783925812861821192530917403151452391805634;
    uint256 constant gammax2 = 10857046999023057135944570762232829481370756359578518086990519993285655852781;
    uint256 constant gammay1 = 4082367875863433681332203403145435568316851327593401208105741076214120093531;
    uint256 constant gammay2 = 8495653923123431417604973247489272438418190587263600148770280649306958101930;
    uint256 constant deltax1 = 14851182385026519130733347721983104654282553742777079841929544496852999650830;
    uint256 constant deltax2 = 1964351795688177131778904898887037215653707777522452412913867306643049106500;
    uint256 constant deltay1 = 20651114766650637392599970932671236830570228751059479390337215770208622826531;
    uint256 constant deltay2 = 20473611537241719129417620362299720963416300717159072989904498352316076681129;


    uint256 constant IC0x = 20876553400492909092564938008062424701718670823801107462584237182941197843269;
    uint256 constant IC0y = 14118150073156953800923220364740154521765871954902069334296533047603132958813;

    uint256 constant IC1x = 11751872932598483865225157026999875848997469018256870984079888707575213536225;
    uint256 constant IC1y = 16573101266666662055206243097157478336420229482192889636244004035800255451436;

    uint256 constant IC2x = 19187622133358541684870151245495868027560212815775096979285116290500346810358;
    uint256 constant IC2y = 2634598039550549095494306711717902165844515700718608158361201397598843640447;

    uint256 constant IC3x = 11245411024013798345650771397701963815622282514561908820532203934783692558595;
    uint256 constant IC3y = 19640627481165582414421572658748621170809516334785092553924003771844522176451;

    uint256 constant IC4x = 18238878975762649486963553429848209276336829020038087282777220049583864567042;
    uint256 constant IC4y = 14742367515024447742894546948212013791221674181002579386998422036842929738803;

    uint256 constant IC5x = 3998033724543664526494972174312946042811186498954247929725454385218622766218;
    uint256 constant IC5y = 10611580499268959984294698821959561887258358499697639843294428947381531205921;

    uint256 constant IC6x = 9738350153185209203299903261143665370927622680632990257081710264540737639849;
    uint256 constant IC6y = 10172965774050057750230592792502943050123008255400033479344937405258353043299;

    uint256 constant IC7x = 2119158042551094554727814493444207415799164597478286744877371250291109970518;
    uint256 constant IC7y = 17586863858360727869006961896280395513691951542811626109376098407672074532151;

    uint256 constant IC8x = 16021097273946418427169586701161212583940076489282485954626995897882758747702;
    uint256 constant IC8y = 3060172530062211212823272986674099116788726043626003327822588036804344604390;

    uint256 constant IC9x = 11023203468154878547727984637237907257034184349038458359446269102718354749666;
    uint256 constant IC9y = 21125500207662134022732398177143790087574171557856770978013682668623709871350;

    uint256 constant IC10x = 12798011145026776357956710903756483242372875545795811844183483533960998788165;
    uint256 constant IC10y = 21338183759995764136000805423983128794456999903421762988675709155492484477666;

    uint256 constant IC11x = 6662846330650078236306577926515543570542103704297135660954219214679444244732;
    uint256 constant IC11y = 104824054359171844739272218448558313971074408062376673540203852730320136881;

    uint256 constant IC12x = 9904712530921419523151588634569562172150181546033594296585278216044379492541;
    uint256 constant IC12y = 3118229103894044564310856472299371012545930042847471011300239853134128872380;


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
