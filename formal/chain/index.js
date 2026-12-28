'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {parseArgs}=require('node:util');
const {root}=require('../../cluster/fabric/tools');
const {compact,emit}=require('../../ev');
const {sha256}=require('./gates/fetch');
const spec=require('./spec'),spi=require('./spi'),bench=require('./bench');
const {certify}=require('../translation/prove');
const read=name=>fs.readFileSync(name,'utf8');
const json=value=>JSON.stringify(value,null,2)+'\n';
const digest=name=>sha256(fs.readFileSync(name));

function run(options={},log=()=>{}){
  const parent=path.join(root,'out/chain');
  fs.mkdirSync(parent,{recursive:true});
  const dir=fs.mkdtempSync(path.join(parent,'run-'));
  function folder(name){
    const p=path.join(dir,name);
    fs.mkdirSync(p);
    return p;
  }
  const save=(name,bytes)=>fs.writeFileSync(path.join(dir,name),bytes);
  const stem=path.join(dir,'program');
  const rtlFiles=['ev_core.v','tt_um_easyverify.v'].map(f=>path.join(root,'src',f));
  const hashes=()=>Object.fromEntries(rtlFiles.map(f=>[path.basename(f),digest(f)]));
  const rtlHashes=hashes();
  let stage='contract';
  try{
    const contract=spec.contract(options.contract?JSON.parse(read(options.contract)):undefined);
    save('contract.json',json(contract));
    const source=options.source?read(options.source):spec.generate(contract);
    save('program.ev',source);
    log('1  SPI mode 0, MSB first. Each half period spans '+contract.halfMin+'..'+contract.halfMax+' clocks.');

    stage='source proof';
    const protocol=spi.prove(folder('protocol'),source,contract);
    log('2  PASS  '+protocol.bytePairs+' byte pairs, '+protocol.stalls+' stalls and '+
      protocol.earlyDeselect+' early deselections proved.');
    stage='firmware';
    if(options.image){
      const candidate=fs.readFileSync(options.image);
      assert(candidate.length&&candidate.length%4===0&&candidate.length<=256,'expected 1..64 binary words');
      save('program.bin',candidate);
    }else emit(stem,compact(source).words);
    const bytes=fs.readFileSync(stem+'.bin');

    stage='translation and RTL proof';
    const {dir:proofDir,...proof}=certify([stem+'.ev',stem+'.bin'],folder('translation'));
    assert.equal(proofDir,path.join(dir,'translation'));
    const image=proof.images[0];
    assert.equal(image.sourceHash,sha256(source));
    assert.equal(image.binaryHash,sha256(bytes));
    assert.equal(image.expanded,protocol.sourceInstructions);
    assert.equal(image.words*4,bytes.length);
    assert.equal(proof.loader.bytes,bytes.length);
    assert(proof.coreStateBits===2101&&proof.singleLaneLoaderProof&&proof.loader.negative);
    if(options.image){
      const words=Array.from({length:image.words},(_,i)=>bytes.readUInt32LE(i*4));
      save('program.hex',words.map(w=>w.toString(16).padStart(8,'0')).join('\n')+'\n');
      save('program.lst',require('../../lib/isa').listing(words));
    }
    log('3  PASS  '+image.expanded+' source instructions to '+image.words+' words. '+proof.intervals+' translation intervals.');
    stage='RTL pin replay';
    const rtl=bench.replay(folder('rtl'),{files:rtlFiles,bytes,contract});
    assert.equal(protocol.scenarios,26);
    assert.equal(protocol.scenarios,new Set(protocol.scenarioNames).size);
    assert.deepEqual(new Set(rtl.cases.map(f=>f.scenario)),new Set(protocol.scenarioNames),
      'every proved wire scenario must have a public pin replay');
    assert.equal(rtl.stalls,protocol.stalls);
    assert.equal(rtl.earlyDeselects,protocol.earlyDeselect);
    assert.equal(rtl.faults,protocol.scenarios-1);
    assert.equal(rtl.recoveries,rtl.faults);
    assert.equal(rtl.exchanges,rtl.recoveries+1);
    log('4  PASS  '+proof.coreStateBits+' state bits and single-lane loader proved. '+rtl.exchanges+' exchanges and '+rtl.faults+' faults replayed.');

    stage='CMOS5L gates';
    const {files,defines,...netlist}=require('./gates').prepare(dir,options);
    if(netlist.kind==='mapped'||netlist.kind==='routed'){
      for(const [f,h] of Object.entries(rtlHashes))assert.equal(netlist.hashes[f],h);
      stage=netlist.kind+' gate equivalence';
      const eq=require('./gates/equivalence').prove(path.join(dir,'gates'),{routed:netlist.kind==='routed'});
      assert.equal(eq.netlistSha256,netlist.netlistSha256);
      assert.equal(eq.verdict,'UNSAT');
      assert(eq.stuckDetected);
      netlist.equivalence=eq;
      log('5  PASS  All '+eq.mappedBits+' '+netlist.kind+' next-state bits and '+eq.outputs+
        ' output bits agree with RTL for arbitrary inputs and related states.');
      if(eq.clockPins)log('   PASS  '+eq.clockPins+' clock pins, '+eq.resetPins+' inactive asynchronous resets, '+
        eq.clockBuffers+' clock buffers. Clock depth '+(eq.minClockDepth===eq.maxClockDepth?
          eq.minClockDepth:eq.minClockDepth+'..'+eq.maxClockDepth)+' stages.');
    }else{
      log('5  Supplied netlist. Running functional pin checks only.');
    }
    stage='CMOS5L pin replay';
    const gates=bench.replay(folder('cells'),{files,defines,bytes,contract});
    bench.compare(rtl,gates);
    assert.equal(rtl.traceHash,gates.traceHash);
    assert.equal(digest(path.join(dir,'rtl/stimulus.txt')),digest(path.join(dir,'cells/stimulus.txt')));
    log('   PASS  '+netlist.cellCount+' '+netlist.kind+' cells. All '+rtl.cycles+
      ' clocks match, including '+rtl.recoveries+' recoveries.');

    stage='negative controls';
    const controls=require('./controls')(folder('controls'),contract,source,bytes,rtl,gates,rtlFiles,{files,defines});
    log('   PASS  Wrong source pin, missing firmware sample and altered trace all detected.');
    assert.deepEqual(hashes(),rtlHashes,'RTL changed during demonstration');
    assert.equal(digest(stem+'.bin'),image.binaryHash);
    assert.equal(sha256(bytes),image.binaryHash);
    assert.equal(digest(stem+'.ev'),image.sourceHash);
    assert.equal(digest(path.join(dir,'gates/netlist.v')),netlist.netlistSha256);

    stage='evidence';
    const {cycles,cases,exchanges,faults,stalls,earlyDeselects,recoveries}=rtl;
    const result={ok:true,contract,source,listing:read(stem+'.lst'),protocol,proof,rtlHashes,netlist,
      replay:{cycles,cases,exchanges,faults,stalls,earlyDeselects,recoveries,rtlHash:rtl.traceHash,gateHash:gates.traceHash,
        stimulusHash:digest(path.join(dir,'rtl/stimulus.txt'))},controls};
    const viewer=require('./viewer');
    const html=viewer.build(result,rtl.trace,gates.trace);
    if(options.check)viewer.check(result,rtl.trace,gates.trace);
    save('index.html',html);
    save('report.json',json(result));
    // Paths are relative to the run directory. Capture the actual solver
    // inputs, logs, source, cell models and both raw traces.
    const paths=fs.readdirSync(dir,{recursive:true}).filter(name=>!name.endsWith('.vvp')&&
      fs.statSync(path.join(dir,name)).isFile()).map(p=>p.split(path.sep).join('/')).sort();
    save('SHA256SUMS',paths.map(p=>digest(path.join(dir,p))+'  '+p+'\n').join(''));
    return {dir,...result};
  }catch(e){
    save('failure.json',json({ok:false,stage,message:e.message,counterexample:e.counterexample}));
    throw Error(stage+' failed. '+e.message+'\nEvidence  '+dir,{cause:e});
  }
}

function cli(args){
  const file={type:'string'},flag={type:'boolean'};
  const {values}=parseArgs({args,options:{contract:file,source:file,image:file,netlist:file,
    'netlist-sha256':file,cells:file,json:flag,check:flag,replay:flag,routed:flag}});
  if(values.replay){
    if(Object.keys(values).some(k=>!['json','replay'].includes(k)))
      throw Error('--replay checks the saved example and accepts only --json');
    const r=require('./replay').replay();
    return console.log(values.json?JSON.stringify(r):[
      'PASS  Saved example. '+r.scenarios+' SPI scenarios and '+r.intervals+' translation intervals proved.',
      'PASS  Both saved traces verified on '+r.cycles+' clocks. ABC proved the archived gate comparison.',
      'Use node ev.js demo --routed --check to rebuild the RTL proofs, routed comparison and simulations.',
      'Logs  '+r.dir].join('\n'));
  }
  for(const [key,value] of Object.entries(values))if(value==='')throw Error('missing value for --'+key);
  const result=run({...values,netlistSha256:values['netlist-sha256']},values.json?undefined:console.log);
  console.log(values.json?JSON.stringify(result):'Open  '+path.join(result.dir,'index.html'));
}
module.exports={run,cli};
