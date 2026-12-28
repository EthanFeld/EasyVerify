'use strict';
const assert=require('node:assert/strict');
const {cases,check}=require('./oracle');
// Use the existing packet builder only as a test fixture.
const {token,data,encode}=require('../usb');
const make=p=>p.kind==='IN'?token(p.address,p.endpoint):data(p.payload);
const wire=packet=>encode(packet).join('');

for (const all of [false,true]) {
  const tests=cases(all);
  assert.equal(new Set(tests.map(p=>JSON.stringify(p))).size,tests.length);
  if (all) {
    assert.equal(tests.filter(p=>p.kind==='IN').length,2048);
    assert.equal(tests.filter(p=>p.payload?.length===1).length,256);
  }
  for (let n=0;n<=8;n++) assert(tests.some(p=>p.payload?.length===n));
  let tail=0,peak=0,damaged=0;
  for (const p of tests) {
    const frame=make(p),line=wire(frame);
    const {stuffed,raw,crc,finalStuff}=check(p,line);
    const width=p.kind==='IN'?5:16;
    assert.deepEqual(raw,[0,0,0,0,0,0,0,1,...frame]);
    assert.equal(crc,frame.slice(-width).reduceRight((n,b)=>2*n+b,0));
    assert.equal(line.length,raw.length+stuffed+3);
    peak=Math.max(peak,stuffed);
    if (finalStuff) {
      tail++;
      assert.throws(()=>check(p,line.slice(0,-4)+'002'),/missing final stuff/);
    }
    if (all) continue;
    // Invert each received cell, then re-encode CRC errors with correct
    // line coding and stuffing. The latter must fail specifically on CRC.
    for (let i=0;i<line.length;i++) {
      const altered=line.slice(0,i)+(line[i]==='1'?'2':'1')+line.slice(i+1);
      assert.throws(()=>check(p,altered),assert.AssertionError);
      damaged++;
    }
    for (let i=frame.length-width;i<frame.length;i++) {
      const altered=frame.slice();
      altered[i]^=1;
      assert.throws(()=>check(p,wire(altered)),/CRC residue/);
      damaged++;
    }
  }
  assert(peak>=12&&tail>=4);
  console.log('PASS',tests.length,'reference packets,',tail,'final stuff cases, max',peak,'stuffed bits');
  if (damaged) console.log('PASS',damaged,'altered cells or CRC bits rejected');
}

const target={kind:'IN',address:112,endpoint:4};
const known='12121211121122212121111211211112002';
assert.equal(check(target,known).crc,0x0e);
assert.throws(()=>check(target,'3'+known.slice(1)),/illegal data symbol/);
assert.throws(()=>check(target,'0'+known.slice(1)),/illegal data symbol/);
assert.throws(()=>check(target,'2'+known.slice(1)),/SYNC/);
assert.throws(()=>check(target,known.slice(0,-4)+'002'),/bit count/);
assert.throws(()=>check(target,known+'2'),/EOP/);
assert.throws(()=>check(target,wire(token(113,4))),/address/);
assert.throws(()=>check(target,wire(token(112,5))),/endpoint/);
assert.throws(()=>check(target,wire(data([]))),/wrong PID/);
const wrong=make(target);
wrong[0]^=1;
assert.throws(()=>check(target,wire(wrong)),/PID complement/);
const tail=wire(token(63,10));
assert.throws(()=>check({kind:'IN',address:63,endpoint:10},
  tail.slice(0,-4)+tail.at(-5)+'002'),/missing stuff transition/);
console.log('PASS known IN 112.4 and targeted symbol, framing, PID, field and stuffing errors');
