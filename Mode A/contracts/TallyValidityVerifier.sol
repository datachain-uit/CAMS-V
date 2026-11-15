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

contract TallyValidityVerifier {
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
    uint256 constant deltax1 = 11932768423152831311058492004827869818894809688899815116652784737838629039900;
    uint256 constant deltax2 = 16745759389277220866929143976303072167179506987704639115586395527109235080593;
    uint256 constant deltay1 = 3472445313255664767562424793560809808105602905980341088084864288738100955886;
    uint256 constant deltay2 = 9528740676883824742494923408667194340927633511021492188550938560242629112239;


    uint256 constant IC0x = 15260790916735069132832039400556903613881942256453153216106299366916932568247;
    uint256 constant IC0y = 8448187936007436418430641426408573275964757177408478083301452651086330640983;

    uint256 constant IC1x = 13667386296173995897216564208532641342556454552982197467323296894102063791462;
    uint256 constant IC1y = 21666843285729819042649252529569335836093534709312381061375940374755207613013;

    uint256 constant IC2x = 1648664569729329894708177046077312419858504921220788850000435485998406375597;
    uint256 constant IC2y = 2673612867591258323564048998674441151891255603053819604814875595664875690708;

    uint256 constant IC3x = 10069964568058625576642280046679279624946984202130125110828910525162938188849;
    uint256 constant IC3y = 5571399763159463743477162851855396360776214906169011103687896189394177230762;

    uint256 constant IC4x = 843316975461718573993553262813571397193596469111263288207666681735686056320;
    uint256 constant IC4y = 11826254518421603423752811823125431694243952916488320125845792983405567305881;

    uint256 constant IC5x = 15331141413059902720258217952624191327257013075857166530472449155243810334397;
    uint256 constant IC5y = 12329304985135567945966531177987936770263104495486772600773455026436907973339;

    uint256 constant IC6x = 18110763124291646085862556602589995486199271227558511735909674239065619744359;
    uint256 constant IC6y = 19651400104689225028256138907184608499154876821929987064089307239657820219284;

    uint256 constant IC7x = 464462489924742362535236394600636639472664518932375130103053978617723488069;
    uint256 constant IC7y = 15404524242095471275621935127356895901353770979895074850334010734103269943725;

    uint256 constant IC8x = 5903620272686214810206854516389897293952674356879014915094402718238531380078;
    uint256 constant IC8y = 4088250303603680052967814090283656829268872724443547590782906485744055260091;

    uint256 constant IC9x = 12065894718182757029427590116179678420678125113329304504242216661694111211651;
    uint256 constant IC9y = 12050505248572956414507976857329489713441903442483897889152699684943463527391;

    uint256 constant IC10x = 318391875682810984095216899121475798293657743815767515001162318848400694860;
    uint256 constant IC10y = 21811073357478119797995502652036115967413516173707244547195855126431765668967;

    uint256 constant IC11x = 3548432211595363661045035124680452322909924655098916986216254015380773347471;
    uint256 constant IC11y = 19081060166549253635128408829539154807069309109500583483092797512558247460132;

    uint256 constant IC12x = 14994040893818915634578842284106322555829561047319415546641072416108555656370;
    uint256 constant IC12y = 13675163605225926695424397425882855173179202228786137949788030164069288505437;

    uint256 constant IC13x = 21162603893662902015029095483598447562941739791276831567152098543146660723800;
    uint256 constant IC13y = 14491814839170210068631364773205300710600701620366332149348648434962278561061;

    uint256 constant IC14x = 2167216934887287095643699639276019168273849641361193985237105855242637223128;
    uint256 constant IC14y = 10700190252702543123826807214364737753628590184017176686904689475766697941500;

    uint256 constant IC15x = 10863741027137760127997810802653233670291141164387009818657603856980832841128;
    uint256 constant IC15y = 17974474591622428151475262324138980244508707561394856698166258362840408291186;

    uint256 constant IC16x = 6154259058922637982190327177296000397625229800309498479678884831176485815426;
    uint256 constant IC16y = 3934262991630883502518756746052110628352111592396634876614826045883847769463;

    uint256 constant IC17x = 484855596617463245845055316575214927046621802763082170133386964212602471476;
    uint256 constant IC17y = 217844012618465128293455127182530021829333745552352805886069877004352584890;

    uint256 constant IC18x = 7081449341777527954697235515616824349611368062536551878953888333545345397156;
    uint256 constant IC18y = 2411236229030024965095650565631165429830861604705759241340750318803458809127;

    uint256 constant IC19x = 19275915373152085261319367336501287428509187131653050804690536115684644238889;
    uint256 constant IC19y = 19230776426709541003347618741191466999236825716271040880488253127688821529821;


    // Memory data
    uint16 constant pVk = 0;
    uint16 constant pPairing = 128;

    uint16 constant pLastMem = 896;

    function verifyProof(uint[2] calldata _pA, uint[2][2] calldata _pB, uint[2] calldata _pC, uint[19] calldata _pubSignals) public view returns (bool) {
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

                g1_mulAccC(_pVk, IC13x, IC13y, calldataload(add(pubSignals, 384)))

                g1_mulAccC(_pVk, IC14x, IC14y, calldataload(add(pubSignals, 416)))

                g1_mulAccC(_pVk, IC15x, IC15y, calldataload(add(pubSignals, 448)))

                g1_mulAccC(_pVk, IC16x, IC16y, calldataload(add(pubSignals, 480)))

                g1_mulAccC(_pVk, IC17x, IC17y, calldataload(add(pubSignals, 512)))

                g1_mulAccC(_pVk, IC18x, IC18y, calldataload(add(pubSignals, 544)))

                g1_mulAccC(_pVk, IC19x, IC19y, calldataload(add(pubSignals, 576)))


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

            checkField(calldataload(add(_pubSignals, 384)))

            checkField(calldataload(add(_pubSignals, 416)))

            checkField(calldataload(add(_pubSignals, 448)))

            checkField(calldataload(add(_pubSignals, 480)))

            checkField(calldataload(add(_pubSignals, 512)))

            checkField(calldataload(add(_pubSignals, 544)))

            checkField(calldataload(add(_pubSignals, 576)))


            // Validate all evaluations
            let isValid := checkPairing(_pA, _pB, _pC, _pubSignals, pMem)

            mstore(0, isValid)
             return(0, 0x20)
         }
     }

    function boundPublicSignalCount() external pure returns (uint256) { return 19; }

    function verifyBoundProof(
        uint256[2] calldata a, uint256[2][2] calldata b,
        uint256[2] calldata c, uint256[] calldata signals
    ) external view returns (bool) {
        if (signals.length != 19) return false;
        uint256[19] memory fixedSignals;
        for (uint256 i = 0; i < 19; i++) fixedSignals[i] = signals[i];
        return this.verifyProof(a, b, c, fixedSignals);
    }

    function circuitSelections() external pure returns (uint256) { return 1; }
    function circuitCandidates() external pure returns (uint256) { return 2; }

    function circuitThreshold() external pure returns (uint256) { return 2; }
}
