'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {parseArgs}=require('node:util');
const {root,work}=require('../../cluster/fabric/tools');
const {prove}=require('./proof');
const {compile,build}=require('../../protocols/i2c/build');
const {emit}=require('../../ev');
const {certify}=require('../translation/prove');
const {replay}=require('./bench');
const {prepare,frozenRoute}=require('../chain/gates');
const {revision,sha256}=require('../chain/gates/fetch');

function controls(dir,source){
  const expect=(name,text,test)=>{
    const sub=path.join(dir,name);
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub,'program.ev'),text);
    let witness;
    try{prove(sub,text,[{name:'read'}]);}
    catch(e){
      if(!e.counterexample)throw e;
      witness=e.counterexample;
    }
    assert(witness&&test(witness),'missing expected counterexample for '+name);
    return witness;
  };
  return {
    wrongPin:expect('wrong-pin',source.replace('lit 0 p0','lit 0 p1'),
      w=>w.actualRX===255&&w.expectedRX!==255),
    earlyTimeout:expect('early-timeout',source.replace('wait 1 1 6000\nstep 56 0 0 od',
      'wait 1 1 5999\nstep 56 0 0 od'),
      w=>!w.driveAndTiming&&Array.from({length:8},(_,i)=>w['s'+i]).includes(5997)),
    lostRotation:expect('lost-rotation',source.replace('od 1','od 0'),w=>!w.driveAndTiming)
  };
}

function run(options={},log=console.log){
  const dir=work('i2c-proof');
  const folder=name=>{const d=path.join(dir,name);fs.mkdirSync(d);return d;};
  const stem=path.join(dir,'program');
  const source=fs.readFileSync(path.join(root,'protocols/i2c/read-400.ev'),'utf8').replace(/\r\n/g,'\n');
  assert.equal(source,build({mode:'read',khz:400}),'stale controller program');
  fs.writeFileSync(stem+'.ev',source);
  const protocol=prove(folder('protocol'),source);
  assert.equal(protocol.scenarios.length,33);
  log('PASS  112 addresses x 256 replies, 19 independently stretched clock releases. '+
    protocol.scenarios.length+' paths and '+protocol.witnesses+' corner witnesses.');
  const negative=controls(folder('controls'),source);
  log('PASS  Counterexamples for SCL sampled as data, one clock early timeout and missing rotation.');
  emit(stem,compile(source));
  const bytes=fs.readFileSync(stem+'.bin');
  const {dir:proofDir,...proof}=certify([stem+'.ev',stem+'.bin'],folder('translation'));
  const image=proof.images[0];
  assert.equal(proofDir,path.join(dir,'translation'));
  assert.equal(image.sourceHash,sha256(source));
  assert.equal(image.binaryHash,sha256(bytes));
  assert.equal(image.expanded,protocol.instructions);
  assert.equal(image.words*4,bytes.length);
  assert.equal(proof.loader.bytes,bytes.length);
  assert(proof.coreStateBits===2101&&proof.singleLaneLoaderProof&&proof.loader.negative);
  log('PASS  '+image.expanded+' instructions to '+image.words+' words, '+proof.intervals+
    ' translation intervals. Core, loader and launch checked.');
  const files=['ev_core.v','tt_um_easyverify.v'].map(f=>path.join(root,'src',f));
  const digest=f=>sha256(fs.readFileSync(f));
  const inputs=()=>Object.fromEntries([...files,path.join(__dirname,'pins.sv')].map(f=>[path.basename(f),digest(f)]));
  const hashes=inputs();
  const rtl=replay(folder('rtl'),bytes,{files});
  assert.deepEqual(new Set(rtl.cases.map(c=>c.name)),new Set(protocol.scenarios));
  log('PASS  One load, '+rtl.transactions+' public-pin transactions and '+rtl.recoveries+
    ' immediate recoveries. Matched '+rtl.cycles+' clocks.');
  let netlist;
  if(options.netlist||options.routed||options.mapped){
    const {files,defines,...meta}=prepare(dir,{...options,netlistSha256:options.netlist?frozenRoute:undefined});
    assert.equal(meta.kind,options.mapped?'mapped':'routed','unexpected netlist source');
    assert.equal(meta.standardCellRevision,revision,'unrecognized cell models');
    const gates=replay(folder('cells'),bytes,{files,defines});
    assert.deepEqual(gates,rtl,'public gate replay differs from RTL');
    assert.equal(meta.netlistSha256,digest(path.join(dir,'gates/netlist.v')));
    netlist={...meta,traceHash:gates.hash};
    log('PASS  '+meta.kind+' pin replay. Every host command, status, enable and pad sample agrees.');
  }
  assert.deepEqual(inputs(),hashes,'inputs changed during replay');
  assert.equal(digest(stem+'.bin'),image.binaryHash);
  assert.equal(digest(stem+'.ev'),image.sourceHash);
  const report={protocol,negative,proof,hashes,rtl,netlist};
  require('./viewer').write(dir,report);
  fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
  log('Open  '+path.join(dir,'index.html'));
  return {dir,...report};
}
module.exports={run,controls};
if(require.main===module){
  const file={type:'string'};
  const flag={type:'boolean'};
  const {values}=parseArgs({options:{netlist:file,cells:file,mapped:flag,routed:flag}});
  assert(!Object.values(values).includes(''),'missing path');
  const modes=[values.netlist,values.mapped,values.routed].filter(Boolean).length;
  assert(modes<=1,'choose one gate source');
  assert(!values.cells||modes===1,'--cells requires --netlist, --routed or --mapped');
  run(values);
}
