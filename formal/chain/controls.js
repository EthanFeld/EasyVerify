'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compact,emit}=require('../../ev');
const {generate}=require('./spec');
const translation=require('../translation/prove');
const {sha256}=require('./gates/fetch');
const bench=require('./bench');

// Only use the simulator to select a mutation. The translation solver and
// the independent gate controller must both detect that mutation themselves.
function disableSample(bytes,rtl){
  const f=rtl.cases[0];
  const {simulate}=require('../../lib/sim');
  const words=Array.from({length:bytes.length/4},(_,i)=>bytes.readUInt32LE(4*i));
  const pins=t=>rtl.trace[f.firstCycle+4+t-2].uio_in&15;
  for(const [pc,word] of words.entries()){
    if(word>>>30!==0||((word>>>16)&7)!==4)continue;
    const mutated=words.slice();
    mutated[pc]^=1<<18;
    const run=simulate(mutated,f.reply,pins,f.lastCycle-f.firstCycle);
    if(!run.fault&&run.rx.at(-1)!==f.rx){
      const changed=Buffer.from(bytes);
      changed.writeUInt32LE(mutated[pc],4*pc);
      return {pc,changed};
    }
  }
  throw Error('no observable P3 sample found on the first exchange');
}

function controls(dir,contract,source,bytes,rtl,gates,files,cellFiles){
  const scratch=name=>{
    const folder=path.join(dir,name);
    fs.mkdirSync(folder);
    return folder;
  };
  // Generate this bad example independently, even for a user-provided source.
  const wrong=generate(contract).replace('msb 1 p3','msb 1 p2');
  const pin=scratch('wrong-pin');
  let witness;
  try{require('./spi').prove(pin,wrong,contract);}
  catch(err){
    if(!err.counterexample)throw err;
    witness=err.counterexample;
  }
  assert(witness&&witness.scenario==='transfer'&&witness.actualRx!==witness.expectedRx,
    'expected a concrete RX failure when sampling chip select');
  const stem=path.join(pin,'wrong');
  fs.writeFileSync(stem+'.ev',wrong);
  emit(stem,compact(wrong).words);
  const accepted=translation.main([stem+'.ev',stem+'.bin'],pin,()=>{});
  const wrongBytes=fs.readFileSync(stem+'.bin');
  assert.equal(accepted.images[0].binaryHash,sha256(wrongBytes));
  let rtlError;
  try{bench.replay(scratch('wrong-pin-rtl'),{bytes:wrongBytes,files,contract,limit:1});}
  catch(err){
    assert.match(err.message,/^SPI case 1 cycle \d+ host RX expected 150 got 0$/);
    rtlError=err.message;
  }
  assert(rtlError,'independent controller accepted the wrong pin');

  // Disable one P3 sample, leaving a well-formed STEP and legal control flow.
  const bad=scratch('missing-sample'),{pc,changed}=disableSample(bytes,rtl);
  fs.writeFileSync(path.join(bad,'changed.bin'),changed);
  translation.models(bad);
  assert.throws(()=>translation.solve(bad,[{name:'missing-sample',source,bytes:changed}]),
    /^Error: translation mismatch,/);
  const model=fs.readFileSync(path.join(bad,'counterexample.txt'),'utf8');
  assert.match(model,/\bsat\s+sat\s+\(/);
  const state=JSON.parse(model.split('\n')[0]);
  assert.equal(state.j,pc);
  const fields=Object.fromEntries([...model.matchAll(/\((expected|actual)\s+(#[bx][0-9a-f]+)\)/gi)].map(m=>[m[1],m[2]]));
  assert(fields.expected&&fields.actual&&fields.expected!==fields.actual,'missing register discrepancy');
  // Feed the rejected image into a separate copy of the same gate bench.
  // Both the pin monitor and the clock of its failing read must agree.
  let gateError,readback;
  try{bench.replay(scratch('missing-sample-gates'),{bytes:changed,contract,limit:1,...cellFiles});}
  catch(err){
    const match=/^SPI case 1 cycle (\d+) host RX expected 150 got (\d+)$/.exec(err.message);
    if(!match)throw err;
    assert.equal(Number(match[1]),gates.cases[0].readCycle);
    readback=Number(match[2]);
    assert.notEqual(readback,gates.cases[0].rx);
    gateError=err.message;
  }
  assert(gateError,'gate monitor accepted the firmware with a disabled sample');

  const cycle=gates.cases[0].sampleCycles[0];
  const row=gates.trace[cycle];
  assert.equal(row.uio_oe,1);
  const trace=gates.trace.slice();
  trace[cycle]={...row,uio_out:row.uio_out^1};
  assert.throws(()=>bench.compare(rtl,{...gates,trace}),
    new RegExp('pin mismatch at cycle '+cycle+', test 1, uio_out'));
  return {
    wrongPin:{witness,rtlError,translationPassed:true,words:accepted.images[0].words},
    missingSample:{pc,bit:18,from:bytes.readUInt32LE(4*pc),to:changed.readUInt32LE(4*pc),
      sourceIndex:state.i,gateError,readback,...fields},
    changedTrace:{cycle,signal:'uio_out[0]',expected:row.uio_out&1,actual:trace[cycle].uio_out&1}
  };
}
module.exports=controls;
module.exports.disableSample=disableSample;
