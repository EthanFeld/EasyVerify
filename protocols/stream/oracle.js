'use strict';
// Judge only the requested fields and the measured J/K/SE0 cells.
// No knowledge of the feeder, firmware, host packing or CRC engine.
const assert=require('node:assert/strict');

function cases(all=false) {
  const out=[];
  const token=(address,endpoint)=>out.push({kind:'IN',address,endpoint});
  const data=payload=>out.push({kind:'DATA0',payload});
  if (all) {
    for (let a=0;a<128;a++) for (let e=0;e<16;e++) token(a,e);
  } else {
    // 63.10 inserts a zero inside the packet and one just before EOP.
    for (const [a,e] of [[112,4],[113,4],[112,5],[0,0],[127,15],[12,8],[63,10]])
      token(a,e);
  }
  data([]);
  if (all) {
    for (let b=0;b<256;b++) data([b]);
  } else {
    // F9 and FA finish with a mandatory stuffed bit.
    for (const b of [0,0xff,0xf9,0xfa,0x55,0xaa]) data([b]);
  }
  for (let n=2;n<=8;n++) {
    data(Array(n).fill(0xff));
    data(Array(n).fill(0));
    data(Array.from({length:n},(_,i)=>(n*73+i*37)&255));
  }
  return out;
}

// Polynomial long division in transmission order, most significant term
// first. XOR the all-ones initial register into the leading coefficients,
// multiply by x^width and divide by the normal (unreflected) polynomial.
// Including the transmitted, complemented CRC leaves a fixed residue.
function residue(bits,width) {
  const divisor=(1<<width)|(width===5?0x05:0x8005);
  const work=bits.concat(Array(width).fill(0));
  for (let i=0;i<width;i++) work[i]^=1;
  for (let i=0;i<bits.length;i++) {
    if (work[i]===0) continue;
    for (let j=0;j<=width;j++) work[i+j]^=(divisor>>>(width-j))&1;
  }
  return work.slice(-width).reduce((r,b)=>2*r+b,0);
}

function check(packet,wire) {
  const token=packet.kind==='IN';
  assert(token||packet.kind==='DATA0','unknown packet kind');
  assert(typeof wire==='string'&&wire.endsWith('002'),'expected two SE0 cells and J at EOP');
  const raw=[];
  let previous='2',ones=0,stuffed=0,finalStuff=false;
  for (const line of wire.slice(0,-3)) {
    assert(line==='1'||line==='2','illegal data symbol');
    const bit=Number(line===previous);
    previous=line;
    finalStuff=ones===6;
    if (finalStuff) {
      assert.equal(bit,0,'missing stuff transition');
      stuffed++;
      ones=0;
    } else {
      raw.push(bit);
      ones=bit?ones+1:0;
    }
  }
  assert.notEqual(ones,6,'missing final stuff before EOP');
  const read=(start,n)=>raw.slice(start,start+n).reduceRight((a,b)=>2*a+b,0);
  assert.equal(read(0,8),0x80,'wrong SYNC');
  const pid=read(8,8);
  assert.equal((pid&15)^(pid>>>4),15,'PID complement');
  assert.equal(pid,token?0x69:0xc3,'wrong PID');
  if (token) {
    assert.equal(raw.length,32,'IN bit count');
    assert.equal(read(16,7),packet.address,'address');
    assert.equal(read(23,4),packet.endpoint,'endpoint');
  } else {
    assert(Array.isArray(packet.payload)&&packet.payload.length<=8,'DATA0 payload length');
    assert.equal(raw.length,32+8*packet.payload.length,'DATA0 bit count');
    for (let i=0;i<packet.payload.length;i++)
      assert.equal(read(16+i*8,8),packet.payload[i],'payload byte '+i);
  }
  const width=token?5:16;
  assert.equal(residue(raw.slice(16),width),token?0x0c:0x800d,'CRC residue');
  return {stuffed,raw,crc:read(raw.length-width,width),finalStuff};
}

module.exports={cases,check,residue};
