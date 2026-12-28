'use strict';
// Recheck every captured transport record and every reported payload CRC.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {check}=require('./check');
const sha=data=>createHash('sha256').update(data).digest('hex');
const reference=process.argv[2] ? null : require('./run.json');
const file=reference ? path.join(__dirname,reference.capture) : process.argv[2];
const data=fs.readFileSync(file);
if (reference) {
  assert.equal(sha(data),reference.captureSHA256,'capture changed');
  for (const [source,hash] of Object.entries(reference.sources)) {
    assert.equal(sha(fs.readFileSync(path.join(__dirname,'../../..',source))),hash,source);
  }
}
const log=JSON.parse(data);
assert.equal(log.image,'EVE');
assert.equal(log.clockHz,60000000);
assert.deepEqual(log.settings,{baudRate:115200,dataBits:8,stopBits:1,parity:'none',flowControl:'none'});
assert.deepEqual(log.errors,[]);
assert.equal(log.records.length,257,'one ping and all 256 challenges required');
let bytes=0;
const checksums=new Set();
for (const [i,row] of log.records.entries()) {
  assert.equal(row.kind,i===0?'ping':'case');
  assert.equal(row.input,i===0?0xa5:i-1);
  assert.equal(row.ok,true);
  assert.match(row.raw,/^[0-9a-f]{32}$/);
  const result=check(Buffer.from(row.raw,'hex'),row.input);
  if (i) {
    checksums.add(result.crc32);
    bytes+=result.first+result.recovery;
  }
}
assert.equal(checksums.size,256);
assert.equal(bytes,402944);
console.log('PASS EVE ping + 256 challenges, 512 delivered frames, 256 rejected FCS errors,',
  bytes,'bytes covered by independent payload CRCs');
console.log('Capture SHA-256',sha(data));
