'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {trace,verify}=require('./host');

// Read wire samples without consulting the host encoder. Enforce the stuff
// after a sixth one, even at packet end. Bit zero on D+ is idle J.
function decode(raw) {
  let prev=0,ones=0,v=0,count=0;
  const data=[];
  for(let i=0;i<(raw[16]>>>1);i++){
    const dp=(raw[i>>3]>>(i&7))&1;
    const b=Number(dp===prev); prev=dp;
    if(ones===6){assert.equal(b,0,'missing stuff transition');ones=0;continue;}
    ones=b?ones+1:0;
    v|=b<<count;
    if(++count===8){data.push(v);v=0;count=0;}
  }
  assert.equal(count,0);
  assert(ones<6);
  if(!data.length)return [];
  assert.equal(data.shift(),0x80);
  assert(data.length>0 && (data[0]^(data[0]>>>4))%16===15);
  if(data[0]===0x4b||data[0]===0xc3){
    let crc=0xffff;
    for(let i=1;i<data.length;i++)for(let k=0;k<8;k++){
      const feedback=(crc>>>15)^((data[i]>>k)&1);
      crc=(crc<<1)&65535;
      if(feedback)crc^=0x8005;
    }
    assert.equal(crc,0x800d,'bad USB residue');
  }else assert(data.length===1 && (data[0]===0xd2 || data[0]===0x1e));
  return data;
}
function replay(log){
  const frames=trace(),observed=[],latencies=[];
  assert.equal(log.image,'EVU');
  assert.equal(log.clockHz,60000000);
  assert.equal(log.settings.baudRate,115200);
  assert.deepEqual(log.errors,[]);
  assert.equal(log.records.length,frames.length+2);
  let cells=0;
  for(const [i,row] of log.records.entries()){
    const id=i<2?254+i:i-2;
    const kind=i===0?'ping':i===1?'start':'packet';
    assert.equal(row.kind,kind);assert.equal(row.input,id);assert.equal(row.ok,true);
    assert.match(row.raw,/^[0-9a-f]{52}$/);
    const raw=Buffer.from(row.raw,'hex');
    assert.equal(raw.subarray(0,3).toString(),'EVU');
    assert.equal(raw[3],id);assert.equal(raw[4],i===1?3:1);
    assert.equal(raw.reduce((a,b)=>a^b),0);
    if(i<2)continue;
    const b=raw.subarray(5,25),f=frames[id];
    const result=verify(f,b);
    assert.deepEqual(decode(b),f.rx,f.label+' packet '+id);
    observed.push(Buffer.from(b).reverse().toString('hex'));
    if(result.cells){latencies.push(result.latency);cells+=result.cells;}
  }
  const summary={packets:frames.length,replies:latencies.length,silent:frames.length-latencies.length,
    cells,minAfterJ:Math.min(...latencies),maxAfterJ:Math.max(...latencies)};
  return {observed,summary};
}
function check(file){
  const reference=file?null:require('./run.json');
  const bytes=fs.readFileSync(file||path.join(__dirname,reference.capture.file));
  if(reference)assert.equal(createHash('sha256').update(bytes).digest('hex'),reference.capture.sha256);
  const r=replay(JSON.parse(bytes));
  if(reference)assert.deepEqual(r.summary,reference.capture.summary);
  console.log('PASS Tang Nano USB digital bench',r.summary);
  return r;
}
if(require.main===module)check(process.argv[2]);
module.exports={check,replay,decode};
