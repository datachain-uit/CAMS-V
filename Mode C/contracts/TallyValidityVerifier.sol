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
    uint256 constant deltax1 = 12228363477430938218296152467018132061707896518094279623015577899675211903102;
    uint256 constant deltax2 = 726190458107874072378272177919608212872371438203213466027836214167553875017;
    uint256 constant deltay1 = 19079105621299079839165560382655386485906852169376753638641067804245901605568;
    uint256 constant deltay2 = 11937217106035457445433532432116162197680940155931654213545645099542664265981;


    uint256 constant IC0x = 9186054297442367914901545880741565272064965994161933274448350794106874314108;
    uint256 constant IC0y = 8425867483474744115951562903833285714812490916465521376535981124520394853280;

    uint256 constant IC1x = 1824491295287528691942188348877134358093675231411554358647119503990359205408;
    uint256 constant IC1y = 1499315791052851762075631256674089971375000601830519208748575036292311351759;

    uint256 constant IC2x = 12369937464626067017520293822573883021475348526687950763791633791536290333609;
    uint256 constant IC2y = 9028227105040977080215283576083143309074168906080812315692041086629748316913;

    uint256 constant IC3x = 18610761328247872411832066055677240029748549291027095627592450807139161385480;
    uint256 constant IC3y = 7902638303811298862744822672795978557596565712252899923547682623576807873486;

    uint256 constant IC4x = 21021251113340319068169122086980028926218411919746434316745089885932026741598;
    uint256 constant IC4y = 13075520344343180565249256597377202637059459758215444686435239900282734284225;

    uint256 constant IC5x = 12211889573917929295782893963406695067876795156669582315646550546771978895705;
    uint256 constant IC5y = 11611581667396201351695251985143238175103343767703644902963354014410463765968;

    uint256 constant IC6x = 11573145134694305827830126953523196391894674948182092912064874077724089156911;
    uint256 constant IC6y = 2349906386003938139883875252101440970695791328618240185955010654265470389940;

    uint256 constant IC7x = 12524984468708170683191709418754412759855927300906337548397394532084997155141;
    uint256 constant IC7y = 3914750708794794456554128872121579637115631833795418234173074262364924140080;

    uint256 constant IC8x = 19202713774089499614363505720740890636812755572882242468773288397647279145735;
    uint256 constant IC8y = 18125552551126893216379910843894610125267207671597488580059407846557237570139;

    uint256 constant IC9x = 19759425167221367843424261064003202001392669974620040153071915619439886988232;
    uint256 constant IC9y = 739907930362250024052240572513837427059621564411777369029082956053624047740;

    uint256 constant IC10x = 18516514548701605254276487489046043548044353919511670178287410106597909088093;
    uint256 constant IC10y = 8220095187738572734488769424947443898055767664630657070169710241137600742361;

    uint256 constant IC11x = 9344865814087396790573218902052587680768791040960915747975849335256298840928;
    uint256 constant IC11y = 4529633677578447926346678143225119677782120384947464106378387143652388647123;

    uint256 constant IC12x = 7130173146841479028642343319750712472781714391475655350726644251564888949271;
    uint256 constant IC12y = 12108391725281350196791041698423678911849436978844047165970427276302801777774;

    uint256 constant IC13x = 3964989078142279659434182542948686634253112512503919107657596391855717639922;
    uint256 constant IC13y = 13415573238686519915742675735039825627075761895602624707050533037931808749655;

    uint256 constant IC14x = 11934418459730561726831543620876609912639144449301457703714011395516783176015;
    uint256 constant IC14y = 10588431300667489945434458912757602228869025984388442964530191277993542934517;

    uint256 constant IC15x = 9373485028946222708300080212360153962092560068838001264066583522555177866413;
    uint256 constant IC15y = 5302664174314889522539055516237942554123247363723133023534495059679061835014;

    uint256 constant IC16x = 11939199783176977154389844490946866998140276217365168801702746432218607469567;
    uint256 constant IC16y = 16085118428816108724576603459650762313483257672030642927726582678096618099741;

    uint256 constant IC17x = 1528330414929500755415281400258625501858552381927903360828741070728393789635;
    uint256 constant IC17y = 1035987441367877108938713832258553011414084788910792463276033437774934226874;

    uint256 constant IC18x = 6930683827815291265223847098824001726690004424442313680439104676410328071645;
    uint256 constant IC18y = 7647123761739540836517220820193175416157607032326168842201792518379215466632;

    uint256 constant IC19x = 17988119732040173412773814633340356924110353949700540443859073348732712978036;
    uint256 constant IC19y = 14360443018816034828819405786171754849355041409585789056990670810768297305627;

    uint256 constant IC20x = 21585746792362047641618922762748851910279762930355929051256365984623692115102;
    uint256 constant IC20y = 18722862262578052553776750352017028553503217435161548286911800737118910026630;

    uint256 constant IC21x = 5396722279021249428233191917148164333864278930428600652389023757601781181102;
    uint256 constant IC21y = 16068480964018927259700141327238870706647374011573274486092030945596111447966;

    uint256 constant IC22x = 9309248778519443391832301401881920461186466651641979171828471548749190716358;
    uint256 constant IC22y = 14593147084086785565017021076761533707709152440480474967193760616050672516253;

    uint256 constant IC23x = 20894231863643916022657198128443302674308998016366197514550617993552888750366;
    uint256 constant IC23y = 17510629791096136357471354959078102375089652283490440419233752070229808211099;

    uint256 constant IC24x = 16933337064088342506663711466104001756482162204028731312893540465944917838331;
    uint256 constant IC24y = 14664442187596780917301188466049009238908499809929475693730419198660296376532;

    uint256 constant IC25x = 10242658115615141285767148942785370351916589549791796190913843074722547424277;
    uint256 constant IC25y = 18021623598633482959411788713438908595031633596236086587708263816417551928853;

    uint256 constant IC26x = 4812388805106567388579813625607849542353569204466291281710204050682064136050;
    uint256 constant IC26y = 6895670108716652440855584238464466006092021570848729121009927486827124496554;

    uint256 constant IC27x = 6724527823474807648944652714830700746617134996460232860278972604872698630692;
    uint256 constant IC27y = 12507325307316219592658434004081329784966535092693954326110841187284417743311;

    uint256 constant IC28x = 5697911096671723171281623252153906789311331896269752728618813381231713985876;
    uint256 constant IC28y = 368180953354812082752829244716822394271156078047722636586679103112915743793;

    uint256 constant IC29x = 2405389083637403925143208627625966351208700212114289605265777852861568119605;
    uint256 constant IC29y = 8115430211644621351514463920790942430311927802016414008866457561051235625010;


    // Memory data
    uint16 constant pVk = 0;
    uint16 constant pPairing = 128;

    uint16 constant pLastMem = 896;

    function verifyProof(uint[2] calldata _pA, uint[2][2] calldata _pB, uint[2] calldata _pC, uint[29] calldata _pubSignals) public view returns (bool) {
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

                g1_mulAccC(_pVk, IC20x, IC20y, calldataload(add(pubSignals, 608)))

                g1_mulAccC(_pVk, IC21x, IC21y, calldataload(add(pubSignals, 640)))

                g1_mulAccC(_pVk, IC22x, IC22y, calldataload(add(pubSignals, 672)))

                g1_mulAccC(_pVk, IC23x, IC23y, calldataload(add(pubSignals, 704)))

                g1_mulAccC(_pVk, IC24x, IC24y, calldataload(add(pubSignals, 736)))

                g1_mulAccC(_pVk, IC25x, IC25y, calldataload(add(pubSignals, 768)))

                g1_mulAccC(_pVk, IC26x, IC26y, calldataload(add(pubSignals, 800)))

                g1_mulAccC(_pVk, IC27x, IC27y, calldataload(add(pubSignals, 832)))

                g1_mulAccC(_pVk, IC28x, IC28y, calldataload(add(pubSignals, 864)))

                g1_mulAccC(_pVk, IC29x, IC29y, calldataload(add(pubSignals, 896)))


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

            checkField(calldataload(add(_pubSignals, 608)))

            checkField(calldataload(add(_pubSignals, 640)))

            checkField(calldataload(add(_pubSignals, 672)))

            checkField(calldataload(add(_pubSignals, 704)))

            checkField(calldataload(add(_pubSignals, 736)))

            checkField(calldataload(add(_pubSignals, 768)))

            checkField(calldataload(add(_pubSignals, 800)))

            checkField(calldataload(add(_pubSignals, 832)))

            checkField(calldataload(add(_pubSignals, 864)))

            checkField(calldataload(add(_pubSignals, 896)))


            // Validate all evaluations
            let isValid := checkPairing(_pA, _pB, _pC, _pubSignals, pMem)

            mstore(0, isValid)
             return(0, 0x20)
         }
     }

    function boundPublicSignalCount() external pure returns (uint256) { return 29; }

    function verifyBoundProof(
        uint256[2] calldata a, uint256[2][2] calldata b,
        uint256[2] calldata c, uint256[] calldata signals
    ) external view returns (bool) {
        if (signals.length != 29) return false;
        uint256[29] memory fixedSignals;
        for (uint256 i = 0; i < 29; i++) fixedSignals[i] = signals[i];
        return this.verifyProof(a, b, c, fixedSignals);
    }

    function circuitSelections() external pure returns (uint256) { return 1; }
    function circuitCandidates() external pure returns (uint256) { return 2; }

    function circuitThreshold() external pure returns (uint256) { return 4; }
}
