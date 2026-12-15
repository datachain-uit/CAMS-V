"use strict";

// Real ballot/partial/tally proofs and real trustee approvals on an ephemeral
// chain. CID content is in memory; no application data/deployments are changed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { ethers } = require("hardhat");
const { groth16 } = require("snarkjs");
const { buildBabyjub, buildPoseidon } = require("circomlibjs");
const { prove, createDiscreteLogSolver, readTotals } = require("../utils/tally");
const { hashElectionId } = require("../utils/ballot");
const { aggregateAcceptedBallots } = require("../utils/aggregation");
const { createTrusteeApprover } = require("../utils/voteApproval");

async function main() {
  async function endAtDeadline(contract) {
    await ethers.provider.send("evm_setNextBlockTimestamp", [Number((await contract.info()).endDate)]);
    await (await contract.endElection()).wait();
  }
  const root = path.resolve(__dirname, "..");
  const read = f => fs.readFileSync(f, "utf8");
  const build = name => path.join(root, "circuits/build", name);
  const vkey = name => JSON.parse(read(path.join(build(name), `${name}_vkey.json`)));
  const instance = read(path.join(root, "circuits/TallyValidity.circom"))
    .match(/BatchTallyValidity\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/);
  const threshold = Number(instance[1]);
  assert.equal(Number(instance[2]), 2, "Regression fixture expects two candidates");
  assert.equal(Number(instance[3]), 1, "Regression fixture expects one selection");
  assert(threshold >= 2);
  const total = 2*threshold-1;
  assert.equal(vkey("PartialDecryption").nPublic, 12);
  assert.equal(vkey("TallyValidity").nPublic, 9 + 5*threshold);
  const bj = await buildBabyjub(), poseidon = await buildPoseidon();
  const { F, subOrder: q } = bj;
  const point = n => bj.mulPointEscalar(bj.Base8, BigInt(n));
  const coords = p => p.map(v => F.toObject(v).toString());
  const H = values => poseidon.F.toObject(poseidon(values));
  const signers = await ethers.getSigners();
  assert(signers.length > total+2, "Need more Hardhat signers for this fixture");
  const admin = signers[0], trustees = signers.slice(1,total+1);
  const aggregator = signers[total+1], outsider = signers[total+2];
  const shares = trustees.map((_,i) => {
    const x = BigInt(i+1); let value = 4567n;
    for (let k=1;k<threshold;k++) value = (value + BigInt(17*k+3)*x**BigInt(k))%q;
    return value;
  });
  const pk = point(4567), electionHash = hashElectionId(poseidon,"R3-test");
  const partialVerifier = await (await ethers.getContractFactory("PartialDecryptionVerifier")).deploy();
  const combinedVerifier = await (await ethers.getContractFactory("VoteProofCombinedVerifier")).deploy();
  await partialVerifier.waitForDeployment(); await combinedVerifier.waitForDeployment();
  const factory = await ethers.getContractFactory("E_Voting");
  const voterSecrets = [12345n,12346n,12347n];
  const depth = [...read(path.join(build("VoteProofCombined"),"VoteProofCombined.sym"))
    .matchAll(/,main\.pathElements\[(\d+)\]/g)].length;
  const leaves = Array(2**depth).fill(0n);
  voterSecrets.forEach((s,i) => {leaves[i] = H(coords(point(s)).map(BigInt));});
  const layers = [leaves];
  for (let k=0;k<depth;k++) {
    const next=[];
    for(let j=0;j<layers[k].length;j+=2) next.push(H([layers[k][j],layers[k][j+1]]));
    layers.push(next);
  }
  const merkleRoot = layers[depth][0];
  const messages = [[1,0],[1,0],[0,1]], ballots = new Map(), votes = new Map();
  for(let i=0;i<3;i++) {
    const ct = {C1x:[],C1y:[],C2x:[],C2y:[]};
    for(let j=0;j<2;j++) {
      const r = BigInt(j===0?7:11), a=coords(point(r));
      const b=coords(bj.addPoint(point(messages[i][j]),bj.mulPointEscalar(pk,r)));
      ct.C1x.push(a[0]); ct.C1y.push(a[1]); ct.C2x.push(b[0]); ct.C2y.push(b[1]);
    }
    ballots.set(`ipfs://fixture-${i}`,ct);
  }
  const fetchBallot = async cid => {
    if(!ballots.has(cid)) throw new Error("CID unavailable");
    return ballots.get(cid);
  };
  const selected = trustees.slice(0,threshold).map(t=>t.address);
  const zeros = [[0,0],[[0,0],[0,0]],[0,0]];
  async function setup(number=3) {
    const contract = await factory.deploy(partialVerifier.target,combinedVerifier.target);
    await contract.waitForDeployment();
    const end = Number((await ethers.provider.getBlock("latest")).timestamp) + 86400;
    await(await contract.setElectionInfo("R3-test","Mode C R3",0,end)).wait();
    for(const c of ["A","B"]) await(await contract.addCandidate(c)).wait();
    await(await contract.setMerkleRoot(ethers.toBeHex(merkleRoot,32))).wait();
    await(await contract.setElectionCryptoParams(electionHash,...coords(pk))).wait();
    await assert.rejects(contract.startElection(),/Trustees not initialized/);
    await(await contract.registerTrustees(trustees.map(t=>t.address),threshold)).wait();
    await assert.rejects(contract.startElection(),/Trustee keys not configured/);
    for(let i=0;i<total;i++) await(await contract.setTrusteePublicKey(trustees[i].address,...coords(point(shares[i])))).wait();
    await(await contract.setAggregator(aggregator.address)).wait();
    await(await contract.startElection()).wait();
    if(number) {
      const approvers = await Promise.all(trustees.slice(0,threshold).map(t =>
        createTrusteeApprover(contract,t,vkey("VoteProofCombined"),fetchBallot)));
      for(let i=0;i<number;i++) {
        const cid=`ipfs://fixture-${i}`;
        if(!votes.has(i)) {
          const key=coords(pk);
          votes.set(i,await prove("VoteProofCombined",{
            sk:String(voterSecrets[i]), hash_pk:String(leaves[i]), root:String(merkleRoot),
            pathElements:Array.from({length:depth},(_,k)=>String(layers[k][(i>>k)^1])),
            pathIndices:Array.from({length:depth},(_,k)=>String((i>>k)&1)),
            election_hash:String(electionHash),PKx:key[0],PKy:key[1],
            r:["7","11"],m:messages[i].map(String),...ballots.get(cid),
          }));
        }
        const vote=votes.get(i);
        const packet={proof:vote.proof,publicSignals:vote.publicSignals,votePayload:{
          nullifier:ethers.toBeHex(BigInt(vote.publicSignals[0]),32),
          hashCipherAll:ethers.toBeHex(BigInt(vote.publicSignals[1]),32),cid,
        }};
        const signatures=await Promise.all(approvers.map(approve=>approve(packet)));
        await(await contract.submitVoteWithTrusteeSignatures(packet.votePayload.nullifier,
          packet.votePayload.hashCipherAll,cid,signatures)).wait();
      }
    }
    return contract;
  }
  const contract=await setup();
  const c1=[coords(point(21)),coords(point(33))];
  const c2=[coords(point(21n*4567n+2n)),coords(point(33n*4567n+1n))];
  await assert.rejects(contract.revealResults([2,1],selected,...zeros,0),/Election not ended/);
  await assert.rejects(contract.connect(aggregator).publishAllCipherTotals(c1,c2),/Election not ended/);
  await endAtDeadline(contract);
  await assert.rejects(contract.connect(trustees[0]).submitPartialDecryption(...zeros,0,c1),/Totals not published/);
  await assert.rejects(contract.setTrusteePublicKey(trustees[0].address,...coords(point(5))),/configuration locked/);
  await assert.rejects(contract.registerTrustees([outsider.address],1),/configuration locked/);
  await assert.rejects(contract.setAggregator(outsider.address),/configuration locked/);
  await assert.rejects(contract.connect(outsider).publishAllCipherTotals(c1,c2),/aggregator only/);
  await assert.rejects(aggregateAcceptedBallots(contract,async()=>{throw new Error("CID unavailable");}),/CID unavailable/);
  const aggregate=await aggregateAcceptedBallots(contract,fetchBallot);
  assert.equal(aggregate.validVotes,3);
  assert.deepEqual(aggregate.C2_total_x,c2.map(p=>p[0]));
  await(await contract.connect(aggregator).publishAllCipherTotals(c1,c2)).wait();
  await assert.rejects(contract.connect(aggregator).publishAllCipherTotals(c1,c2),/Totals already published/);
  console.log(`PASS: ${threshold}/${total} real trustee ballot approvals; immutable keys/totals, ended phase and complete aggregation`);
  const {context,C1,C2}=await readTotals(contract);
  function partialInput(i,domain=context,cipher=C1) {
    const key=coords(point(shares[i]));
    const D=cipher.map(p=>coords(bj.mulPointEscalar(p.map(v=>F.e(v)),shares[i])));
    return {context:domain,PKx:key[0],PKy:key[1],s_i:String(shares[i]),
      C1x:cipher.map(p=>p[0]),C1y:cipher.map(p=>p[1]),Dx:D.map(p=>p[0]),Dy:D.map(p=>p[1])};
  }
  const partials=[],Ds=[];
  for(let i=0;i<threshold;i++) {
    const input=partialInput(i);
    partials.push(await prove("PartialDecryption",input));
    Ds.push(input.Dx.map((x,j)=>[x,input.Dy[j]]));
  }
  const submit=(c,i,result,D)=>c.connect(trustees[i]).submitPartialDecryption(...result.args,result.binding,D);
  const wrong=structuredClone(Ds[0]);wrong[0]=coords(point(1));
  await assert.rejects(submit(contract,0,partials[0],wrong),/Invalid partial proof/);
  await assert.rejects(submit(contract,1,partials[0],Ds[0]),/Invalid partial proof/);
  await assert.rejects(submit(contract,0,partials[0],[...Ds[0]].reverse()),/Invalid partial proof/);
  await assert.rejects(submit(contract,0,partials[0],Ds[0].slice(0,1)),/Length mismatch/);
  await assert.rejects(contract.connect(outsider).submitPartialDecryption(...partials[0].args,partials[0].binding,Ds[0]),/Not trustee/);
  const otherDomain=await prove("PartialDecryption",partialInput(0,String(BigInt(context)+1n)));
  await assert.rejects(submit(contract,0,otherDomain,Ds[0]),/Invalid partial proof/);
  const alias={...partialInput(0),s_i:String(shares[0]+q)};
  const raw=(name,input)=>groth16.fullProve(input,path.join(build(name),`${name}_js/${name}.wasm`),path.join(build(name),`${name}.zkey`));
  await assert.rejects(raw("PartialDecryption",alias),/Assert Failed|Error in template/);
  assert.equal(await contract.thresholdCount(),0n);
  for(let i=0;i<threshold-1;i++) await(await submit(contract,i,partials[i],Ds[i])).wait();
  await assert.rejects(contract.revealResults([2,1],selected,...zeros,0),/Not enough partial decryptions/);
  await(await submit(contract,threshold-1,partials[threshold-1],Ds[threshold-1])).wait();
  await assert.rejects(submit(contract,0,partials[0],Ds[0]),/Already published/);
  assert.equal(await contract.thresholdCount(),BigInt(threshold));
  console.log("PASS: per-candidate partials bind PK/C1/D/domain; threshold counts only atomic verified submissions");
  const lambda=Array.from(await contract.lagrangeWeights(selected),String);
  const checkWeights=async indexes=>{
    const weights=await contract.lagrangeWeights(indexes.map(i=>trustees[i].address));
    assert.equal(indexes.reduce((acc,index,j)=>(acc+shares[index]*weights[j])%q,0n),4567n);
  };
  await checkWeights(Array.from({length:threshold},(_,i)=>i));
  await checkWeights(Array.from({length:threshold},(_,i)=>total-1-i));
  const mask=j=>Ds.reduce((acc,D,i)=>bj.addPoint(acc,bj.mulPointEscalar(D[j].map(v=>F.e(v)),BigInt(lambda[i]))),[F.e(0),F.e(1)]);
  const input={context,maxVotes:"3",C2x:C2.map(p=>p[0]),C2y:C2.map(p=>p[1]),
    Dx:C2.map((_,j)=>Ds.map(D=>D[j][0])),Dy:C2.map((_,j)=>Ds.map(D=>D[j][1])),lambda,counts:["2","1"]};
  const tp=await prove("TallyValidity",input);
  const tally=await ethers.getContractAt("TallyVerifierOnChain",await contract.tallyVerifier());
  assert.equal(await tally.verifyBoundProof(...tp.args,tp.publicSignals),true);
  assert.equal(await contract.resultRevealed(),false);
  await assert.rejects(contract.revealResults([1,2],selected,...tp.args,tp.binding),/Invalid tally proof/);
  await assert.rejects(contract.revealResults([4,1],selected,...tp.args,tp.binding),/Count exceeds ballots/);
  const duplicate=[...selected];duplicate[1]=duplicate[0];
  await assert.rejects(contract.revealResults([2,1],duplicate,...tp.args,tp.binding),/Duplicate trustees/);
  const missing=[...selected];missing[0]=trustees.at(-1).address;
  await assert.rejects(contract.revealResults([2,1],missing,...tp.args,tp.binding),/Missing trustee partial/);
  await assert.rejects(contract.revealResults([2,1],selected.slice(1),...tp.args,tp.binding),/Wrong trustee count/);
  await assert.rejects(contract.revealResults([2,1],[...selected].reverse(),...tp.args,tp.binding),/Invalid tally proof/);
  await assert.rejects(contract.connect(outsider).revealResults([2,1],selected,...tp.args,tp.binding),/Not authorized/);
  for(const counts of [[3,3],[1,0]]) {
    await assert.rejects(contract.revealResults(counts,selected,...tp.args,tp.binding),/Count sum mismatch/);
    const bad={...input,counts:counts.map(String),C2x:[],C2y:[]};
    for(let j=0;j<2;j++){const ct=coords(bj.addPoint(mask(j),point(counts[j])));bad.C2x.push(ct[0]);bad.C2y.push(ct[1]);}
    await assert.rejects(raw("TallyValidity",bad),/Assert Failed|Error in template/);
  }
  const forged={...input,lambda:Array(threshold).fill("1"),C2x:[],C2y:[]};
  for(let j=0;j<2;j++){
    const sum=Ds.reduce((acc,D)=>bj.addPoint(acc,D[j].map(v=>F.e(v))),[F.e(0),F.e(1)]);
    const ct=coords(bj.addPoint(sum,point(input.counts[j])));forged.C2x.push(ct[0]);forged.C2y.push(ct[1]);
  }
  const forgedProof=await prove("TallyValidity",forged);
  await assert.rejects(contract.revealResults([2,1],selected,...forgedProof.args,forgedProof.binding),/Invalid tally proof/);
  await(await contract.revealResults([2,1],selected,...tp.args,tp.binding)).wait();
  assert.equal((await contract.candidates(0)).voteCount,2n);assert.equal((await contract.candidates(1)).voteCount,1n);
  await assert.rejects(contract.revealResults([2,1],selected,...tp.args,tp.binding),/Results already revealed/);
  for(const fragment of ["verifyPartialProof(uint256[2],uint256[2][2],uint256[2],uint256[1])","publishPartialDecryption(uint256[2][])","revealResults(uint256[])"]){
    assert.equal(contract.interface.hasFunction(fragment),false);
  }
  console.log("PASS: selected trustee set, derived weights, C2/D/counts and count sum enforced; results recorded once; legacy bypass absent");
  const second=await setup();await endAtDeadline(second);
  await(await second.connect(aggregator).publishAllCipherTotals(c1,c2)).wait();
  await assert.rejects(submit(second,0,partials[0],Ds[0]),/Invalid partial proof/);
  const solve=createDiscreteLogSolver(bj,100001);
  for(const n of [0,1,10000,10001,100000,100001]) assert.equal(solve(point(n)),n);
  assert.throws(()=>solve(point(100002)),/exceeds accepted ballot count/);
  const large={...input,maxVotes:"10001",counts:["10001","0"],C2x:[],C2y:[]};
  for(let j=0;j<2;j++){const ct=coords(bj.addPoint(mask(j),point(large.counts[j])));large.C2x.push(ct[0]);large.C2y.push(ct[1]);}
  await prove("TallyValidity",large);
  const empty=await setup(0);await endAtDeadline(empty);
  const identity=[["0","1"],["0","1"]];await(await empty.connect(aggregator).publishAllCipherTotals(identity,identity)).wait();
  const ec=String(await empty.decryptionContext());
  for(let i=0;i<threshold;i++)await(await submit(empty,i,await prove("PartialDecryption",partialInput(i,ec,identity)),identity)).wait();
  const et=await prove("TallyValidity",{context:ec,maxVotes:"0",C2x:["0","0"],C2y:["1","1"],
    Dx:Array.from({length:2},()=>Array(threshold).fill("0")),Dy:Array.from({length:2},()=>Array(threshold).fill("1")),lambda,counts:["0","0"]});
  await(await empty.revealResults([0,0],selected,...et.args,et.binding)).wait();
  console.log("PASS: cross-contract replay rejected; BSGS beyond 10000; real 10001-count proof and verified zero-ballot election");
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),"mode-c-r3-prepare-"));
  try {
    for(const file of ["scripts/prepare.js","circuits/VoteProofCombined.circom","circuits/PartialDecryption.circom","circuits/TallyValidity.circom","circuits/DecryptionPrimitives.circom","scripts/gen_voter.js","scripts/prepare_voters.js","test/register.js","test/vote.js","test/partial.js","test/tally.js","test/aggregate.js"]){
      const dest=path.join(fixture,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(root,file),dest);
    }
    for(let i=0;i<2;i++)execFileSync(process.execPath,[path.join(fixture,"scripts/prepare.js"),"16","4","2",String(total),String(threshold)]);
    assert.match(read(path.join(fixture,"circuits/TallyValidity.circom")),new RegExp(`BatchTallyValidity\\(${threshold}, 4, 2\\)`));
    execFileSync("circom",[path.join(fixture,"circuits/TallyValidity.circom"),"--wasm","-l",path.join(root,"node_modules"),"-o",fixture]);
    const wc=await require(path.join(fixture,"TallyValidity_js/witness_calculator.js"))(fs.readFileSync(path.join(fixture,"TallyValidity_js/TallyValidity.wasm")));
    const multi={context,maxVotes:"3",lambda,counts:["3","2","1","0"],C2x:[],C2y:[],
      Dx:Array.from({length:4},()=>Ds.map(D=>D[0][0])),Dy:Array.from({length:4},()=>Ds.map(D=>D[0][1]))};
    const setCipher=()=>{multi.C2x=[];multi.C2y=[];for(const count of multi.counts){const ct=coords(bj.addPoint(mask(0),point(count)));multi.C2x.push(ct[0]);multi.C2y.push(ct[1]);}};
    setCipher();await wc.calculateWitness(multi,true);multi.counts=["3","3","1","0"];setCipher();
    await assert.rejects(wc.calculateWitness(multi,true),/Assert Failed|Error in template/);
  } finally {fs.rmSync(fixture,{recursive:true,force:true});}
  console.log("PASS: configurable threshold retained; compiled 4-candidate/2-selection scenario enforces total count");
  console.log("Mode C R3 regression tests: PASS");
}

main().then(()=>process.exit(0)).catch(error=>{console.error(error);process.exit(1);});
