'use strict';
// Decode the browser's raw bytes independently. Only "input" and "raw"
// are used for scoring, and the required input order is fixed below.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const meta=require('./run.json');

function expected(x){
  // Four circular neighbours per group. Reconstruct every position
  // directly rather than reusing the capture page's byte rotation.
  let result=0;
  for(let pos=0;pos<8;pos++){
    const pins=Array.from({length:8},(_,i)=>!!(x&(1<<((pos+i)%8))));
    if(pins.slice(0,4).some(Boolean) && pins.slice(4).some(Boolean)) result|=1<<pos;
  }
  return result;
}
function evaluate(log) {
  assert.equal(log.image,'EVB');
  assert.equal(log.clockHz,27000000);
  assert.deepEqual(log.settings,{baudRate:115200,dataBits:8,stopBits:1,parity:'none',flowControl:'none'});
  assert.deepEqual(log.usb,{usbProductId:0x6010,usbVendorId:0x0403});
  assert.deepEqual(log.errors,[]);
  const rows=log.records;
  assert.equal(rows.length,259);
  const start=Buffer.from(rows[0].raw,'hex')[3];
  let ones=0;
  for(const [i,row] of rows.entries()){
    const late=i===257;
    const kind=!i?'ping':late?'timeout':i===258?'recovery':'vote';
    const token=!i?90:late?255:i===258?3:i-1;
    const tag=late?255:i===258?0:(start+i)&255;
    assert.equal(row.kind,kind);
    assert.equal(row.input,token);
    assert.match(row.raw,/^[0-9a-f]{20}$/);
    const reply=Buffer.from(row.raw,'hex');
    assert.equal(reply.subarray(0,3).toString(),'EVB');
    assert.equal(reply.reduce((x,b)=>x^b,0),0,'checksum');
    assert.equal(reply[3],tag,'sequence');
    assert.equal(reply[4],token,'echo');
    assert.equal(reply[5],late?0:expected(token),'decision');
    assert.equal(reply.readUInt16LE(6),late?399:366,'cycles');
    assert.equal(reply[8],late?0xe1:0xac,'status');
    assert.equal(row.ok,true);
    assert.ok(Number.isFinite(row.roundTripMs) && row.roundTripMs>0);
    if(kind==='vote') for(let bit=0;bit<8;bit++) ones+=(reply[5]>>>bit)&1;
  }
  assert.equal(ones,8*15*15);
  const times=rows.slice(1,257).map(r=>r.roundTripMs).sort((a,b)=>a-b);
  return {sweepMs:Date.parse(rows[256].finished)-Date.parse(rows[1].started),
    medianMs:Number(((times[127]+times[128])/2).toFixed(3)),ones,zeros:2048-ones,firstTag:start};
}
const bytes=fs.readFileSync(process.argv[2]||path.join(__dirname,meta.capture.file));
if(!process.argv[2])assert.equal(createHash('sha256').update(bytes).digest('hex'),meta.capture.sha256);
const log=JSON.parse(bytes);
console.log('PASS 256 inputs, 2048 decisions, late group rejected, recovery',evaluate(log));
// Ensure a plausible wrong outcome cannot hide behind a valid checksum.
for(const [row,byte,reason] of [[5,5,/decision/],[11,3,/sequence/],[257,8,/status/],[258,3,/sequence/]]){
  const copy=structuredClone(log);
  const packet=Buffer.from(copy.records[row].raw,'hex');
  packet[byte]^=1;packet[9]^=1;
  copy.records[row].raw=packet.toString('hex');
  assert.throws(()=>evaluate(copy),reason);
}
console.log('PASS rejected four rechecksummed negative controls');
