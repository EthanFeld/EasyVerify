'use strict';
// Independent replay uses a minimum search over active sensors. No data
// from the UI's scorer, compiler, controller or grant monitor is trusted.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');

function replay(log) {
  assert.equal(log.image,'EVG');
  assert.equal(log.clockHz,27000000);
  assert.deepEqual(log.settings,{baudRate:115200,dataBits:8,stopBits:1,parity:'none',flowControl:'none'});
  assert.deepEqual(log.usb,{usbProductId:0x6010,usbVendorId:0x0403});
  assert.deepEqual(log.errors,[]);
  assert.equal(log.records.length,257);
  const initial=Buffer.from(log.records[0].raw,'hex')[3];
  const slots=[0,0,0,0],grants=[0,0,0,0],times=[];
  let idle=0,changed=0,nonexclusive=0,staticSlots=0;
  for(const [i,r] of log.records.entries()){
    const token=i?i-1:0x5a;
    assert.equal(r.kind,i?'grant':'ping');
    assert.equal(r.input,token);
    assert.match(r.raw,/^[0-9a-f]{24}$/);
    const b=Buffer.from(r.raw,'hex');
    assert.equal(b.reduce((x,y)=>x^y,0),0,'integrity');
    assert.equal(b.subarray(0,3).toString(),'EVG');
    assert.equal(b[3],(initial+i)%256,'sequence');
    assert.equal(b[4],token,'echo');
    const priority=(token>>4)&3, flip=token>>6;
    const eligible=[0,1,2,3].filter(k=>token&(1<<k));
    const [winner]=eligible.sort((x,y)=>(x^priority)-(y^priority));
    const expected=eligible.length?2**winner:0;
    const raw=b[5]>>4;
    assert.equal(b[5]&15,expected,'owner');
    assert.equal(raw,flip===3?15-expected:expected,'raw sample');
    assert.equal(b[6],expected?token^[49,98,147,196][winner]:255,'payload');
    assert.equal(b[7],expected?1:3,'framing');
    assert.equal(b.readUInt16LE(8),373,'cycles');
    assert.equal(b[10],0,'monitor');
    assert.equal(r.ok,true);
    assert(Number.isFinite(r.roundTripMs)&&r.roundTripMs>0);
    if(!i)continue;
    slots[flip]++;
    if(expected)grants[winner]++;else idle++;
    if(raw!==expected)changed++;
    if(raw&(raw-1))nonexclusive++;
    if(eligible.includes(priority))staticSlots++;
    times.push(r.roundTripMs);
  }
  assert.deepEqual(slots,[64,64,64,64]);
  assert.deepEqual(grants,[60,60,60,60]);
  assert.deepEqual([idle,changed,nonexclusive,staticSlots],[16,64,64,128]);
  times.sort((x,y)=>x-y);
  return {initial,slots,grants,idle,changed,nonexclusive,staticSlots,
    sweepMs:Date.parse(log.records[256].finished)-Date.parse(log.records[1].started),
    medianMs:(times[127]+times[128])/2};
}
if(require.main===module){
  const capture=process.argv[2]?null:require('./run.json').capture;
  const bytes=fs.readFileSync(process.argv[2]||path.join(__dirname,capture.file));
  if(capture)assert.equal(createHash('sha256').update(bytes).digest('hex'),capture.sha256);
  const log=JSON.parse(bytes);
  console.log('PASS 256 tokens, 240 frames, 16 idle, 64 corrupted raw vectors',replay(log));
  for(const [byte,mask,why] of [[3,1,/sequence/],[5,1,/owner/],[5,16,/raw sample/],
    [6,1,/payload/],[7,2,/framing/],[8,1,/cycles/],[10,1,/monitor/]]){
    const copy=structuredClone(log),r=copy.records[256],b=Buffer.from(r.raw,'hex');
    b[byte]^=mask;b[11]^=mask;r.raw=b.toString('hex');
    assert.throws(()=>replay(copy),why);
  }
  console.log('PASS seven corrupt replies rejected despite updated checksums');
}
module.exports={replay};
