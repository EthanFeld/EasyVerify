'use strict';
// Decode the physical run with the contract judge. The quick replay needs no
// simulator. vectors.js regenerates the separate byte-exact RTL predictions.
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const {tasks}=require('../../../challenge/blind/spec');
const {vectors}=require('../../../challenge/blind/vectors');
const {verify,passive}=require('../../../challenge/blind/oracle');
const sha=b=>createHash('sha256').update(b).digest('hex');
const bundle=fs.readFileSync(path.join(__dirname,'vectors-browser.js'),'utf8');
const cases=JSON.parse(bundle.slice(bundle.indexOf('const vectors=')+14,bundle.lastIndexOf(';')));
function decode(b,id){
  assert.equal(b.subarray(0,3).toString(),'EVB');
  assert.equal(b[3],id);assert.equal(b.reduce((a,b)=>a^b,0),0);
  const ticks=b.readUInt16LE(6),changes=b[8],d=[];
  assert.equal(b.length,10+changes*3);
  assert(changes && changes<=128 && ticks && b[4]<=1);
  let last=-1,prior;
  for(let j=9;j<b.length-1;j+=3){
    const t=b.readUInt16LE(j),v=b[j+2];
    assert(t>last && t<ticks && (last>=0 || t===0));
    assert.equal((v&15)&~(v>>4),0);
    assert.notEqual(v,prior);
    while(d.length<t)d.push(prior);
    prior=v;last=t;
  }
  while(d.length<ticks)d.push(prior);
  return {rx:[b[5]],fault:b[4],d,changes};
}
function replay(log){
  assert.equal(log.image,'EVB');assert.equal(log.clockHz,60e6);
  assert.equal(log.settings.baudRate,115200);
  assert.deepEqual(log.errors,[]);
  assert.equal(log.records.length,155);assert.equal(cases.length,154);
  let ticks=0,events=0,nominal=0,heldOut=0,mutants=0,timeouts=0;
  const names=new Set();
  for(const [i,row] of log.records.entries()){
    const id=i?i-1:0;
    const expected=cases[id];
    assert.equal(expected.id,id);
    assert.equal(row.kind,i?'case':'ping');assert.equal(row.input,id);
    assert.equal(row.ok,true);assert.match(row.raw,/^(?:[0-9a-f]{2})+$/);
    const b=Buffer.from(row.raw,'hex');
    const r=decode(b,id);
    assert.deepEqual([...b],expected.expected,'RTL mismatch, ID '+id);
    if(i===0)continue;
    const pos=id<120?Math.floor(id/4):id<150?id-120:tasks.findIndex(t=>t.id===expected.name);
    const task=tasks[pos],v=vectors[pos].cases[id<120?id%4:0];
    assert.equal(task.id,expected.name);
    if(id<120){
      verify(task,v,r);
      names.add(task.id);nominal++;if(id%4)heldOut++;
    }else if(id<150){
      assert.throws(()=>verify(task,v,r),assert.AssertionError);mutants++;
    }else{
      assert(passive.has(task.id));assert.equal(r.fault,1);
      assert(r.d.every(v=>v===0) && r.d.length<=4105);timeouts++;
    }
    ticks+=r.d.length;events+=r.changes;
  }
  return {tasks:names.size,nominal,heldOut,mutants,timeouts,ticks,events};
}
function check(file){
  const ref=file?null:require('./run.json');
  const b=fs.readFileSync(file||path.join(__dirname,ref.capture.file));
  if(ref){
    assert.equal(sha(b),ref.capture.sha256);
    assert.equal(sha(bundle),ref.capture.vectorsSha256);
  }
  const result=replay(JSON.parse(b));
  if(ref)assert.deepEqual(result,ref.capture.summary);
  console.log('PASS FPGA blind trial',result);
}
if(require.main===module)check(process.argv[2]);
module.exports={replay,decode};
