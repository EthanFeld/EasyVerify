'use strict';
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {root,work}=require('../../cluster/fabric/tools');
const {contract,generate}=require('./spec');
const {parse}=require('../translation/reader');
const {sha256}=require('./gates/fetch');
const {compact,emit}=require('../../ev');
const dir=work('chain-test');
const src=generate(contract()),ref=require('./results.json');
const from=p=>fs.readFileSync(path.join(root,p),'utf8');
assert.deepEqual(parse(src),parse(from('protocols/target/spi-target-mode0.ev')));
assert.equal(sha256(src),ref.proof.images[0].sourceHash);
const stem=path.join(dir,'candidate');
const {words}=compact(src);
emit(stem,words);
const bytes=fs.readFileSync(stem+'.bin');
assert.equal(sha256(bytes),ref.proof.images[0].binaryHash);
assert.equal(ref.controls.missingSample.readback,0x16);
assert.equal(ref.controls.missingSample.pc,6);
assert.equal(ref.controls.wrongPin.translationPassed,true);
assert.equal(ref.replay.rtlHash,ref.replay.gateHash);
assert.equal(ref.replay.cases.filter(f=>f.kind==='exchange').length,26);
assert.equal(ref.replay.faults,25);
assert.equal(ref.replay.recoveries,25);
assert.equal(ref.protocol.scenarios,26);
assert.deepEqual(new Set(ref.replay.cases.map(f=>f.scenario)),new Set(ref.protocol.scenarioNames));
assert.equal(ref.replay.cycles,15133);
const eq=ref.netlist.equivalence;
assert.equal(ref.netlist.kind,'routed');
assert.equal(eq.netlistSha256,require('./gates').frozenRoute);
assert.equal(eq.clockPins,6269);
assert.equal(eq.resetPins,6269);
assert.equal(eq.clockBuffers,933);
assert.equal(eq.netlistSha256,ref.netlist.netlistSha256);
assert.equal(eq.verdict,'UNSAT');
assert.equal(eq.outputs,24);
assert.equal(eq.mappedBits,eq.rtlBits-eq.unmatchedRtlBits+eq.replicas);
assert(eq.stuckDetected);
assert.notDeepEqual(compact(generate(contract({...contract(),stallLimit:128}))).words,words);
for(const patch of [{bits:7},{mode:1},{stallLimit:31},{clockHz:0},{halfMin:7},{extra:1},{tailMax:4}])
  assert.throws(()=>contract({...contract(),...patch}));
console.log('PASS generated source agrees with the existing target and reference binary');

// A changed comparison must be rejected even if the tool exits normally.
// Invert the sole AIGER output literal without changing any gate or input.
const aig=fs.readFileSync(path.join(__dirname,'gates/joint.aig'));
const first=aig.indexOf(10)+1,last=aig.indexOf(10,first);
const lit=Number(aig.subarray(first,last).toString('ascii'));
assert(Number.isInteger(lit)&&lit>1);
const inverted=Buffer.concat([aig.subarray(0,first),Buffer.from(String(lit^1)),aig.subarray(last)]);
fs.writeFileSync(path.join(dir,'joint.aig'),inverted);
const {solveAig}=require('./gates/equivalence');
assert.throws(()=>solveAig(dir,eq),/stored miter digest mismatch/);
assert.throws(()=>solveAig(dir,{...eq,aigSha256:sha256(inverted)}),/gate equivalence unproved/);
assert.match(fs.readFileSync(path.join(dir,'proof.log'),'utf8'),/^SATISFIABLE\b/m);
console.log('PASS altered gate comparison rejected by the digest and the solver');

// The first P3 instruction on disk can be unreachable on the actual bus.
// During idle this branch skips a sample and lands on the usual WAIT.
const alternate=src.replace('wait 2 0 65536',
  'branch 2 1 skip\nstep 1 0 1 msb 1 p3\nskip:\nwait 2 0 65536');
const other=path.join(dir,'branch');
emit(other,compact(alternate).words);
const custom=fs.readFileSync(other+'.bin');
const rtl=require('./bench').replay(dir,{bytes:custom,contract:contract(),limit:1,
  files:['ev_core.v','tt_um_easyverify.v'].map(name=>path.join(root,'src',name))});
assert.equal(require('./controls').disableSample(custom,rtl).pc,8);
console.log('PASS skipped a dead sampling instruction and selected the live sample');

function reject(args,message){
  const r=spawnSync(process.execPath,['ev.js','demo','--json',...args],
    {encoding:'utf8',cwd:root,windowsHide:true,timeout:90000});
  assert.equal(r.status,1,r.stderr);
  const result=JSON.parse(r.stdout);
  assert.equal(result.ok,false);
  assert.match(result.error,message);
  const out=result.error.split('\nEvidence  ').at(-1);
  assert(fs.existsSync(path.join(out,'failure.json')));
  for(const f of ['report.json','index.html'])assert(!fs.existsSync(path.join(out,f)));
}
fs.writeFileSync(stem+'.ev',src.replace('1 p3','1 p2'));
reject(['--source',stem+'.ev'],/source proof failed.*received byte/);
bytes[26]^=4;
fs.writeFileSync(stem+'.bin',bytes);
reject(['--image',stem+'.bin'],/translation and RTL proof failed.*translation mismatch/);
console.log('PASS failed proofs leave diagnostics and no success report');

// Run the actual offline page script in a minimal DOM. Verify downloaded
// byte streams, all timeline views, controls and evidence on disk.
class Element{
  constructor(){this.children=[];}
  append(...els){this.children.push(...els);}
  add(el){this.append(el);}
  setAttribute(k,v){this[k]=v;}
  click(){if(this.download)downloaded[this.download]=this.href;}
}
const html=from('demo/chain/index.html');
const {expand}=require('./replay');
assert.throws(()=>expand([[0,0,0,0,0,0,0],[0,1,0,0,0,0,0]],3),/invalid waveform interval/);
const el=Object.fromEntries([...html.matchAll(/\bid="(\w+)"/g)].map(m=>[m[1],new Element()]));
el.evidence.textContent=html.split('id="evidence">')[1].split('</script>')[0];
const downloaded={};
const document={getElementById:id=>el[id],createElement:()=>new Element()};
vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{
  document,Option:class {},Blob:class {constructor([part]){this.part=part;}},
  URL:{createObjectURL:x=>x.part},setTimeout:()=>{}
},{timeout:3000});
assert.equal(el.steps.children.length,5);
assert.equal(el.bits.children.length,8);
el.bits.children[1].onclick();
assert.equal(+el.cursor.value,ref.replay.cases[0].sampleCycles[1]);
assert.match(el.sample.innerHTML,/Word 12/);
assert.equal(el.faultMap.children.length,25);
for(const btn of el.faultMap.children){
  btn.onclick();
  const test=+el.frame.value;
  assert.notEqual(ref.replay.cases[test-1].kind,'exchange');
  el.recover.onclick();
  assert.equal(+el.frame.value,test+1);
  assert.equal(ref.replay.cases[test].recoveryOf,test);
}
for(const btn of el.steps.children)btn.onclick();
assert.equal(el.next.textContent,'Restart ↺');
el.next.onclick();
assert.match(el.story.innerHTML,/What must the target do/);
for(let i=0;i<=ref.replay.cases.length;i++){
  el.frame.onchange({target:{value:i}});
  assert.match(el.result.innerHTML,/clocks match/);
  assert(!el.wave.innerHTML.includes('NaN'));
  el.cursor.oninput({target:{value:el.cursor.max}});
}
assert.equal(el.faults.children.length,4);
for(const btn of el.faults.children)btn.onclick();
assert.match(el.diagnosis.innerHTML,/Lane B/);
el.faults.children[2].onclick();
assert.match(el.diagnosis.innerHTML,/changed bit/);
for(const btn of el.downloads.children)btn.onclick();
assert.deepEqual(JSON.parse(downloaded['report.json']),ref);
assert.deepEqual(JSON.parse(downloaded['contract.json']),ref.contract);
assert.equal(downloaded['program.ev'],src);
assert.equal(sha256(downloaded['program.bin']),ref.proof.images[0].binaryHash);
assert.equal(sha256(downloaded['rtl.csv']),ref.replay.rtlHash);
assert.equal(sha256(downloaded['gates.csv']),ref.replay.gateHash);
console.log('PASS five stages, bit navigation, loader, 51 transactions, 25 recoveries and six downloads');
