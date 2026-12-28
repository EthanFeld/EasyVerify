'use strict';
// Standalone reference checks. Run with Node 22 or later, no npm install.
const assert=require('node:assert/strict');
const zlib=require('node:zlib');
const {body,crc32,encode,decode,symbols,unsymbols,corpus,pcap}=require('./frames');

assert.equal(crc32([]),0);
assert.equal(crc32(Buffer.from('123456789')),0xcbf43926);
const base={dst:'12:34:56:78:9A:BC',src:[2,0,0,0,0,1],type:0x88b5};
const header=Buffer.from('123456789abc02000000000188b5','hex');
assert.deepEqual(body(base),header);
assert.deepEqual(body({...base,type:0x0600}).subarray(12),Buffer.from([6,0]));
assert.deepEqual(body({...base,type:0xffff}).subarray(12),Buffer.from([255,255]));
for (const bad of [{type:0x05ff},{type:65536},{type:NaN},{type:0x0800+0.5},
  {dst:'12:34:56:78:9g:bc'},{src:[0,0,0,0,1]},{payload:Buffer.alloc(1501)},
  {payload:[256]},{payload:[-1]},{payload:[3.5]}])
  assert.throws(()=>body({...base,...bad}));

// Every legal payload size. Independently build expected padded bytes before
// consulting zlib and checking the on-wire byte order and full-frame residue.
for (let n=0;n<=1500;n++) {
  const payload=Buffer.alloc(n);
  for (let j=0;j<n;j++) payload[j]=(n+31*j)&255;
  const raw=body({...base,payload});
  const wire=encode(raw);
  const expected=Buffer.concat([header,payload,Buffer.alloc(Math.max(0,46-n))]);
  assert.equal(raw.length,14+n);
  assert.equal(wire.length,expected.length+12);
  assert.equal(wire.subarray(0,8).toString('hex'),'55555555555555d5');
  assert.deepEqual(wire.subarray(8,-4),expected);
  assert.equal(wire.readUInt32LE(wire.length-4),zlib.crc32(expected));
  assert.equal(crc32(wire.subarray(8)),0x2144df1c);
  assert.deepEqual(decode(wire),expected);
}
const inputs=corpus();
assert.deepEqual(inputs.map(b=>b.length),[42,14,59,60,61,270,1513,1514]);
assert.deepEqual(inputs,corpus());
const wires=inputs.map(encode);
assert.deepEqual(wires.map(w=>w.subarray(-4).toString('hex')),
  ['51a78d1c','6b900a59','017d7e8d','1c88c607','cddd4e40','8ccae35d','4a04fc58','43721776']);
for (const wire of wires) {
  assert.equal(zlib.crc32(wire.subarray(8)),0x2144df1c);
  const cells=symbols(wire);
  assert.equal(cells.length,16*wire.length);
  assert.deepEqual(unsymbols(cells),wire);
  assert.deepEqual(decode(unsymbols(cells)),decode(wire));
}
// 01 and 80 distinguish both polarity and in-octet bit order.
assert.deepEqual([...symbols([0x01])],[2,1,1,2,1,2,1,2,1,2,1,2,1,2,1,2]);
assert.deepEqual([...symbols([0x80])],[1,2,1,2,1,2,1,2,1,2,1,2,1,2,2,1]);
for (const pair of [[0,0],[1,1],[2,2],[0,2],[1,0],[3,0]]) {
  const cells=symbols([0x55]);
  cells.set(pair,10);
  assert.throws(()=>unsymbols(cells),/transition at bit 5/);
}
for (const n of [0,1,2,15,17])
  assert.throws(()=>unsymbols(Buffer.alloc(n)),/Partial or empty/);
for (const n of [13,1515]) {
  assert.throws(()=>encode(Buffer.alloc(n)),/frame body/);
  assert.throws(()=>pcap([Buffer.alloc(n)]),/frame body/);
}
for (const n of [71,1527]) assert.throws(()=>decode(Buffer.alloc(n)),/length/);

// Invert every bit individually, including preamble, SFD, padding and FCS.
let faults=0;
for (const packet of [wires[0],wires.at(-1)]) {
  const bad=Buffer.from(packet);
  for (let j=0;j<bad.length;j++) for (let bit=0;bit<8;bit++) {
    bad[j]^=1<<bit;
    assert.throws(()=>decode(bad),j<8?/preamble or SFD/:/FCS/);
    bad[j]^=1<<bit;
    faults++;
  }
}

// Parse an independent view of the classic pcap layout. Include a timestamp
// rollover plus one unpadded input to check exact retention of supplied bytes.
const records=[...wires.map(decode),header,...Array(820).fill(decode(wires.at(-1)))];
const capture=pcap(records);
assert.equal(capture.subarray(0,24).toString('hex'),'d4c3b2a1020004000000000000000000ffff000001000000');
let offset=24, start=0;
for (const packet of records) {
  assert.equal(capture.readUInt32LE(offset),Math.floor(start/1e6));
  assert.equal(capture.readUInt32LE(offset+4),start%1e6);
  assert.equal(capture.readUInt32LE(offset+8),packet.length);
  assert.equal(capture.readUInt32LE(offset+12),packet.length);
  offset+=16;
  assert.deepEqual(capture.subarray(offset,offset+packet.length),packet);
  offset+=packet.length;
  start+=Math.ceil((24+Math.max(packet.length,60))*0.8);
}
assert.equal(offset,capture.length);
assert.ok(start>1e6);
console.log('PASS Ethernet reference: 1501 payload lengths vs zlib, 8 Manchester vectors, '+
  faults+' rejected bit flips, '+records.length+' PCAP records.');
