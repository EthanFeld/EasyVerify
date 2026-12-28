'use strict';
// Rebuild the offline walkthrough from the exact two public-port recordings.
// Save a run as the reference explicitly. Normal demos never edit the repo.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {sha256}=require('./gates/fetch');
const {root}=require('../../cluster/fabric/tools');
const reference=path.join(__dirname,'results.json');
const page=path.join(root,'demo/chain/index.html');
const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
const keys=['cycle','test','ui_in','uio_in','uo_out','uio_out','uio_oe'];
function compress(trace,hash){
  const records=[keys.join(',')],changes=[];
  let last='';
  for(const [i,row] of trace.entries()){
    const values=keys.slice(1).map(k=>row[k]);
    assert.equal(row.cycle,i);
    const line=values.join(',');
    if(line!==last)changes.push([i,...values]);
    last=line;
    records.push(i+','+line);
  }
  assert.equal(sha256(records.join('\n')+'\n'),hash,'unexpected pin recording');
  return changes;
}
function build(result,rtl,gates){
  const r=result.replay;
  assert(result.ok&&r.cycles===rtl.length&&r.cycles===gates.length);
  const data={...result,rtl:compress(rtl,r.rtlHash),gates:compress(gates,r.gateHash)};
  const template=read(path.join(__dirname,'template.html'));
  assert.equal(template.split('<!--EVIDENCE-->').length,2);
  return template.replace('<!--EVIDENCE-->',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
}
// Tool versions may change the mapped netlist, area, or the SAT model picked
// among many legal witnesses. Compare the portable observations and rebuild
// the checked-in page from those observations and its archived provenance.
function stable(r){
  const {netlist,controls,rtlHashes,...rest}=r;
  const {wrongPin,missingSample,changedTrace}=controls;
  const {expected,actual,...rejection}=missingSample;
  assert(wrongPin.witness.expectedRx!==wrongPin.witness.actualRx&&actual!==expected);
  return {...rest,rtlHashes,
    wrongPinRTL:wrongPin.rtlError,wrongPinTranslated:wrongPin.translationPassed,rejection,changedTrace};
}
function check(result,rtl,gates){
  const ref=JSON.parse(read(reference));
  assert.equal(sha256(fs.readFileSync(path.join(__dirname,'gates/joint.aig'))),
    ref.netlist.equivalence.aigSha256,'stored miter digest mismatch');
  if(result.netlist.kind==='mapped'||result.netlist.kind==='routed'){
    assert(result.netlist.equivalence?.verdict==='UNSAT'&&result.netlist.equivalence.stuckDetected);
    assert.equal(result.netlist.standardCellRevision,ref.netlist.standardCellRevision,'mapped cell library changed');
    if(result.netlist.kind==='routed')checkRoute(result.netlist);
  }
  assert.deepEqual(stable(result),stable(ref),'SPI replay differs from reference');
  assert.equal(sha256(build(ref,rtl,gates)),sha256(read(page)),'outdated SPI walkthrough');
}
function checkRoute(n){
  const eq=n.equivalence;
  assert.equal(n.netlistSha256,require('./gates').frozenRoute);
  assert.equal(eq.netlistSha256,n.netlistSha256);
  assert.equal(eq.mappedBits,6269);
  assert.equal(eq.replicas,12);
  assert.equal(eq.outputs,24);
  assert.equal(eq.clockPins,eq.mappedBits);
  assert.equal(eq.resetPins,eq.mappedBits);
  assert.equal(eq.highTies,eq.mappedBits);
  assert(eq.clockBuffers>0&&eq.minClockDepth>0&&eq.maxClockDepth>=eq.minClockDepth);
}
function publish(dir){
  const report=JSON.parse(read(path.join(dir,'report.json')));
  const trace=folder=>read(path.join(dir,folder,'trace.csv')).trimEnd().split('\n').slice(1).map(line=>{
    const fields=line.split(',').map(Number);
    return Object.fromEntries(keys.map((k,i)=>[k,fields[i]]));
  });
  const html=build(report,trace('rtl'),trace('cells'));
  assert.equal(sha256(fs.readFileSync(path.join(dir,'program.bin'))),report.proof.images[0].binaryHash);
  assert.equal(sha256(report.source),report.proof.images[0].sourceHash);
  assert.equal(report.netlist.kind,'routed','reference must use the frozen routed netlist');
  checkRoute(report.netlist);
  assert.equal(report.netlist.equivalence.verdict,'UNSAT');
  assert.equal(sha256(fs.readFileSync(path.join(dir,'gates/joint.aig'))),report.netlist.equivalence.aigSha256);
  assert.equal(report.netlist.equivalence.netlistSha256,report.netlist.netlistSha256);
  assert.equal(report.source,require('./spec').generate(require('./spec').contract()));
  assert.deepEqual(report.contract,require('./spec').contract());
  fs.mkdirSync(path.dirname(page),{recursive:true});
  fs.copyFileSync(path.join(dir,'gates/joint.aig'),path.join(__dirname,'gates/joint.aig'));
  fs.writeFileSync(reference,JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(page,html);
}
if(require.main===module)publish(process.argv[2]);
module.exports={build,check,page,keys};
