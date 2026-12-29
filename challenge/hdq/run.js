'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {read,hash,verify,evaluate}=require('./score');
const {work}=require('../../cluster/fabric/tools');
const {compact,emit}=require('../../ev');
const {main:translation,certify}=require('../../formal/translation/prove');
const {prepare,frozenRoute}=require('../../formal/chain/gates');
const {replay}=require('./bench');
const {prove,guard,witness}=require('./proof');

function run({routed=false,write=false}={}){
  const manifest=verify(),{vectors,expectation,generate}=require('./judge');
  assert.deepEqual(vectors,generate());
  const dir=work('hdq');
  function folder(name){
    const sub=path.join(dir,name);
    fs.mkdirSync(sub,{recursive:true});
    return sub;
  }
  const original=read('read.ev').toString(),repair=read('repaired.ev').toString();
  const control=guard(repair,74);
  const first=evaluate(original),second=evaluate(repair),mutant=evaluate(control);
  assert.deepEqual(first,JSON.parse(read('first.json')));
  assert.deepEqual(second,JSON.parse(read('repaired.json')));
  assert.equal(first.passed,0);
  assert.equal(second.passed,manifest.cases);
  assert.equal(mutant.passed,manifest.cases);
  assert.equal(vectors[0].name,'example');
  assert.equal(vectors.filter(f=>f.name==='example').length,manifest.publicCases);
  console.log('Original',first.passed,'of',first.cases,'repair and guard-74 control each pass',manifest.heldOut,'held-out cases');
  const protocol=prove(folder('proof'),original,repair);
  console.log('PASS',protocol.theorems,'nonvacuous protocol obligations,',protocol.controls,
    'negative controls. Unique false acceptance at gap 190, width 146.');

  const images={},proofs={};
  for(const [key,source,score] of [['read',original,first],['repaired',repair,second],['guard74',control,mutant]]){
    const stem=path.join(dir,key);
    fs.writeFileSync(stem+'.ev',source);
    const words=compact(source).words;
    emit(stem,words);
    const args=[stem+'.ev',stem+'.bin'],log=folder(key+'-proof');
    const p=key==='repaired'?certify(args,log):translation(args,log,()=>{});
    const image=p.images[0];
    assert.equal(image.sourceHash,score.source);
    assert.equal(image.binaryHash,score.binary);
    assert.equal(image.binaryHash,hash(fs.readFileSync(stem+'.bin')));
    assert.equal(image.words,words.length);
    images[key]=words;
    proofs[key]={...image,queries:p.queries};
    if(key==='repaired'){
      assert(p.singleLaneLoaderProof&&p.coreStateBits===2101);
      console.log('PASS core, port, translation, loaded image and negative loader test');
    }
  }
  // Diagnose the wrong answers on actual pins. Ensure the normal judge
  // rejects each and then predict the exact failure independently.
  function failure(name,rows,end,rx,fault){
    const last=rows.at(-1);
    assert.notDeepEqual([end,rx,fault],['end','rx','fault'].map(k=>expectation(last)[k]));
    // The judge stops constructing pulses at the first error. Only
    // these two diagnostic peers continue through eight finite pulses
    // to expose what a noncompliant controller actually does afterward.
    let fall=1660;
    const pulses=last.gaps.map((gap,i)=>{
      assert(gap>0&&last.widths[i]>0);
      fall+=gap;
      return [fall,fall+last.widths[i]];
    });
    const peer=t=>Number(pulses.some(([lo,hi])=>lo<=t&&t<hi));
    const wrong=f=>f===last?{...expectation(f),peer,end,rx,fault}:expectation(f);
    const result=replay(folder(name+'-error'),images[name],rows,wrong);
    return {end,rx,fault,...result};
  }
  const early=failure('read',[vectors[0]],1926,1,1);
  const rtl=replay(folder('rtl'),images.repaired,vectors,expectation);
  assert.equal(rtl.recoveries,64);
  assert.equal(rtl.faults,64);
  console.log('PASS one load,',rtl.transactions,'RTL transactions,',rtl.cycles,'clocks,',rtl.recoveries,'recoveries');
  const heldOut=vectors.slice(1);
  assert.equal(new Set(heldOut.map(v=>v.address)).size,128);
  assert.equal(new Set(heldOut.filter(v=>!expectation(v).fault).map(v=>v.data)).size,256);
  const w=expectation(witness);
  assert.deepEqual([w.end,w.rx,w.fault],[1998,0,1]);
  const correct=replay(folder('witness'),images.repaired,[witness],expectation);
  // The same image must match the original 401 pin contracts and then
  // exhibit the solver's false acceptance on transaction 402.
  const missed=failure('guard74',[...vectors,witness],3503,0x69,0);
  console.log('PASS reproduced the original early fault and the guard-74 false success on RTL');
  const results={heldOut:heldOut.length,protocol,proofs,early,rtl,
    counterexample:{witness,correct:{end:w.end,rx:w.rx,fault:w.fault,...correct},missed}};
  function record(name,value){
    if(write)fs.writeFileSync(path.join(__dirname,name),JSON.stringify(value,null,2)+'\n');
    else assert.deepEqual(value,JSON.parse(read(name)));
  }
  record('results.json',results);
  if(routed){
    const gate=prepare(dir,{routed:true});
    assert.equal(gate.netlistSha256,frozenRoute);
    assert(gate.standardCellRevision,'use pinned IHP cells');
    const names=['corner-85-3','late-0-277','recover-late-0-277'];
    const cases=names.map(n=>vectors.find(v=>v.name===n));
    const baseline=replay(folder('subset'),images.repaired,cases,expectation);
    const measured=replay(folder('routed'),images.repaired,cases,expectation,gate);
    assert.deepEqual(measured,baseline);
    record('routed.json',{cases:names,...measured,netlist:gate.netlistSha256,
      cells:gate.cellCount,pdk:gate.standardCellRevision});
    console.log('PASS matching routed pin trace across',measured.cycles,'clocks');
  }
  return results;
}
if(require.main===module){
  const {values}=require('node:util').parseArgs({options:{routed:{type:'boolean'},write:{type:'boolean'}}});
  run(values);
}
module.exports={run};
