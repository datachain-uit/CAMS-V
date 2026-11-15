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
    uint256 constant deltax1 = 10389821613485367274027768025523488129212917654884842792974135560159582757686;
    uint256 constant deltax2 = 16745500229484468633271888004405585249872239224225635163213775559136276475018;
    uint256 constant deltay1 = 21491669293889153640749369895716731941678219051681722585204921301052911576215;
    uint256 constant deltay2 = 17891157820775670420742132560074170359857144238548022386586054295689310066664;


    uint256 constant IC0x = 6023638724474099837257774843238372594273982914309765935830712033210672999744;
    uint256 constant IC0y = 20853024953458749906607041441898058229940413969283922720686062954983022680417;

    uint256 constant IC1x = 13398937075510719774837623098686818855864457549503141959081047526019153111757;
    uint256 constant IC1y = 19359626139872049209620939867299988733632539017444271986429350748665736221258;

    uint256 constant IC2x = 19949271502207464989328707705175685674979787640117510198158350239726919508800;
    uint256 constant IC2y = 11983959160825564281558087533737905696725177898578321337561392976130547197546;

    uint256 constant IC3x = 13834904387221571517897771671860435118903068915029557161073294671511434233244;
    uint256 constant IC3y = 12948248537499724088402049141986376328556669206351484679923770862675448538991;

    uint256 constant IC4x = 16500574996155842751690073554518230757123565018754246585152375025454958585048;
    uint256 constant IC4y = 16913796597443044899141504600075828608117804036919297449432751870777545348046;

    uint256 constant IC5x = 9761038575595359602090978444967687612350719084521612672429744753000852204949;
    uint256 constant IC5y = 6047678706904431575387204735834636683154885353649194230228596319721963524105;

    uint256 constant IC6x = 19183338611144459028800062974109785411965202029025297744648438760497640949775;
    uint256 constant IC6y = 18539205292111198959441678307463059643059672477920617694563075472052197720229;

    uint256 constant IC7x = 9701883366933811943376765182419171881469512934222061288854559197685028251404;
    uint256 constant IC7y = 3834001039811354606954399094463737456240303825619302791948548399792395308548;

    uint256 constant IC8x = 1375858784964533165714281159739870324269240137358570928095981726815320311593;
    uint256 constant IC8y = 1605991588647787838438230160789016276597354498373117026390714373721237617463;

    uint256 constant IC9x = 19760414494676190838051529640585804263749773126555095161129720409189321691864;
    uint256 constant IC9y = 745133901678060955532089076079157701157577828152092580847701775195590298727;

    uint256 constant IC10x = 7978254712411537381167130096671551661257294826023998947237871868724602349974;
    uint256 constant IC10y = 15956061780149854446026571111784612845041150790038447666356531975317679660327;

    uint256 constant IC11x = 2272608210123250664395227804425918748736443964719863449847826274597343045027;
    uint256 constant IC11y = 12077744031090133816242764174700321015190387535282625389916180643048540455073;

    uint256 constant IC12x = 7449040473654222751273667348964100346380494260400214528516801295095857225632;
    uint256 constant IC12y = 1967686584920235788185701889107954046571075815320772157686124909083634626308;

    uint256 constant IC13x = 3535259092031690877474739409336548572356458856814191634535475709432335346344;
    uint256 constant IC13y = 10041623306193688160303398943829287168282369638074669386823557400892145934091;

    uint256 constant IC14x = 19426445181475508815507741976728938941325971688435719354331811842830122466586;
    uint256 constant IC14y = 3466746832551146630428624349115736392799094920258743004454667937415204334654;

    uint256 constant IC15x = 19662873898544625204329388630990512050969473791799781684427320714795577404882;
    uint256 constant IC15y = 8481172432271268956837384855000550190869107913877245273009312563825588852001;

    uint256 constant IC16x = 14299613171691024016699998342027042320751556151060006046566425152636167402426;
    uint256 constant IC16y = 6934657149464382744984321011905703613866725228571003795431011251096896486116;

    uint256 constant IC17x = 2118698410232076904167381764021496291257308259407893716597271405447499027643;
    uint256 constant IC17y = 17708103996341317947580035274705395662117581171154315221587487358837980660796;

    uint256 constant IC18x = 9893619833105480174231188367540149023501720902312590838650496213821606768178;
    uint256 constant IC18y = 13236398794659166708550357717173991391881887679696718645875396223586098970318;

    uint256 constant IC19x = 5558064771838732951554416911234185112814268710623569893465299061790102059559;
    uint256 constant IC19y = 15492258647387390286436306190353100693604496686165958429388951154458498397533;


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
