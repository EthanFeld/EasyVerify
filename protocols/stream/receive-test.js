'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {check,residue}=require('./oracle');
const {encode}=require('../usb');

// The stimulus never supplies a residue or a result to the checker.
// After the run, compare every command AND every pre-shift output on
// the second bank, including the full 16-cell drain and the STOP.
function audit({width,bits,accept},line){
  const fields=line.split(' ');
  assert.equal(fields.length,3);
  const [verdict,commands,q]=fields;
  const pulses=commands.split(',').map(Number);
  assert.equal(verdict,String(+accept),'wrong receive verdict');
  assert.equal(pulses.length,bits.length+17);
  assert.equal(q.length,pulses.length);
  let state=(1<<width)-1;
  for(let i=0;i<pulses.length;i++){
    assert.equal(q[i],String(state&1),'wrong receive Q0 at '+i);
    const flush=i>=bits.length;
    const feedback=flush?0:bits[i]^(state&1);
    assert.equal(pulses[i],i===pulses.length-1?28:feedback?15:6,'wrong receive command at '+i);
    state=(state>>>1)^(feedback?(width===5?0x14:0xa001):0);
  }
  assert.equal(state,0);
  const observed=parseInt(q.slice(-17,-17+width),2);
  assert.equal(observed,residue(bits,width),'measured residue disagrees with long division');
  assert.equal(observed===(width===5?0x0c:0x800d),accept,'residue vs expected acceptance');
}

function inspectRx(list,logs,receive){
  assert.equal(list.length,logs.length);
  assert.equal(list.length,receive.length);
  let accepted=0;
  for(const [i,{packet,peer}] of list.entries()){
    const slots=logs[i].split(' ')[1];
    const bits=Array.from(slots.replaceAll('0','').slice(16),x=>Number(x)-2);
    const accept=peer!==3;
    audit({bits,width:packet.kind==='IN'?5:16,accept},receive[i]);
    accepted+=+accept;
  }
  assert.equal(receive[0],receive[2],'receiver did not recover');
  return {accepted,rejected:list.length-accepted};
}

// Select ten real captures. Change one protected bit at a time, then
// restore correct NRZI and stuffing without recomputing the CRC. Each
// batch ends with the untouched wire recording on the same loaded bank.
function challenge(dir,list,logs,run){
  const tests=[];
  for(let n=-1;n<=8;n++){
    const i=list.findIndex(({packet:p})=>n===-1
      ? p.kind==='IN'&&p.address===63&&p.endpoint===10
      : p.kind==='DATA0'&&p.payload.length===n&&p.payload.every(b=>b===255));
    assert(i>=0);
    const width=n===-1?5:16;
    const original=logs[i].split(' ')[0];
    const {raw}=check(list[i].packet,original);
    for(let k=16;k<raw.length;k++){
      const altered=raw.slice();
      altered[k]^=1;
      const wire=encode(altered.slice(8)).join('');
      assert.notEqual(wire,original);
      const bits=altered.slice(16);
      assert.notEqual(residue(bits,width),width===5?0x0c:0x800d);
      tests.push({width,bits,wire,accept:false});
    }
    tests.push({width,bits:raw.slice(16),wire:original,accept:true});
  }
  assert.equal(tests.length,458);
  const lines=tests.map(({width,wire,accept})=>[width,+accept,wire.length,...wire].join(' '));
  fs.writeFileSync(path.join(dir,'receive.txt'),[lines.length,...lines,''].join('\n'));
  run();
  const replies=fs.readFileSync(path.join(dir,'damage-wire.txt'),'utf8').trim().split(/\r?\n/);
  assert.equal(replies.length,tests.length);
  tests.forEach((t,i)=>audit(t,replies[i]));
  console.log('PASS 448 individual field and CRC bit errors rejected, 10 clean recoveries');
}
module.exports={inspectRx,challenge};
