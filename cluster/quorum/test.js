'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {compile}=require('./program');
const {prove}=require('./proof');
const {trial}=require('./trial');
const {replay}=require('./replay');
const {build,load}=require('./run');
const {work}=require('../fabric/tools');

for (let d=1;d<=40;d++) {
  const tree=compile(d), p=prove(tree), n=2**d;
  assert.deepEqual([p.shards,p.nodes,p.replicas,p.voteBits],[n,5*n-1,3*n,192*n]);
  assert.deepEqual([p.rolesChecked,p.localCases,p.linksChecked],[d+2,8*d+16,2*d+3]);
  assert.deepEqual([p.period,p.sampleSlack,p.releasedTicks],[20*(d+1)+4,1,2]);
  assert.equal(p.period,tree.period);
  assert.equal(p.clusterTicksUpperBound,64*p.period+2*(d+1));
  assert.equal(p.nodes,p.levels.reduce((s,l)=>s+l.copies,0));
  assert(p.levels.every(l=>l.words<=64 && l.period===p.period));
  if (d<=8) {
    const f=prove(tree,{},{flat:true});
    assert.deepEqual(f.levels,p.levels);
    assert.deepEqual([f.rolesChecked,f.localCases,f.linksChecked],[p.nodes,p.flatCases,p.flatLinks]);
  }
  const run=trial(p);
  assert.equal(run.distinctTargets,Math.min(n,32));
  assert.equal(run.pairs[0].before.changed.shard,n-1);
  assert.equal(run.pairs[0].after.distant.shard,0);
  const distinct=new Set();
  // Independent enumeration of the XOR stripes for small trees. Check
  // all 32 positions and both endpoints against the compact evaluator.
  if (d<=8) for (const [j,{before,after}] of run.pairs.entries()) {
    const index=Math.floor((31-j)*(n-1)/31);
    const stripe=k=>{
      const mask=j<<2;
      const odd=0xaa&~mask, even=0x55&~mask;
      const parity=x=>x.toString(2).split('1').length%2^1;
      return parity(k&(even|mask))+2*parity(k&(odd|mask));
    };
    const votes=Array.from({length:n},(_,i)=>[3,5,6,7][stripe(i)^stripe(index)^(j%3)]);
    for (const item of [before,after]) {
      distinct.add(votes.join(''));
      assert.equal(item.changed.votes,votes[index]);
      assert.equal(item.distant.votes,votes[n-1-index]);
      assert.equal(item.ready,votes.reduce((a,v)=>a+(v&1)+(v>>1&1)+(v>>2),0));
      votes[index]&=votes[index]-1;
    }
  }
  if (d===7 || d===8) assert.equal(distinct.size,64);
}
console.log('PASS 40 depths, 1,280 veto pairs, explicit cross-checks through 256 shards');

const tree=compile(40), p=prove(tree);
assert.deepEqual([p.nodes,p.voteBits,p.clusterTicksUpperBound],[5497558138879,211106232532992,52818]);
for (const d of [0,2.5,41,NaN]) assert.throws(()=>compile(d),/depth/);
assert.throws(()=>prove({...tree,depth:39}),/one image/);
assert.throws(()=>prove(tree,{maxDelay:6}),/outside guarded drive/);
assert.throws(()=>prove(tree,{skew:2}),/guarded drive|released tick/);
assert.throws(()=>prove(tree,{minDelay:2}),/invalid link budget/);
assert.throws(()=>prove(tree,{},{flat:true}),/limited to depth/);
assert.throws(()=>prove(tree,{},{deadline:52817}),/deadline/);
prove(tree,{},{deadline:52818});
console.log('PASS reject weaker timing, topology mismatch and one-tick deadline miss');

const dir=work('quorum-test');
build(dir,40);
assert.deepEqual(prove(load(dir,40)),p);
function reject(h,edit,reason) {
  const file=path.join(dir,'h'+h+'.bin'), bytes=fs.readFileSync(file);
  try {
    fs.writeFileSync(file,edit(Buffer.from(bytes)));
    assert.throws(()=>prove(load(dir,40)),reason);
  } finally { fs.writeFileSync(file,bytes); }
}
function flip(h,pc,bit,re) {
  reject(h,b=>{b[pc*4+(bit>>3)]^=1<<(bit&7);return b;},re);
}
flip(0,0,20,/wrong upward/);        // Constant instead of TX0
flip(1,3,28,/reordered pin/);       // P2 read twice
flip(1,4,26,/wrong quorum/);        // Approve 000
flip(1,8,27,/wrong grant/);         // Grant without a quorum
flip(1,4,0,/input-dependent/);      // One path longer by one tick
flip(41,17,28,/wrong grant/);       // Root splits a healthy tree
reject(0,b=>{b[0]--; b[8]++; return b;},/outside guarded drive/);
reject(1,b=>b.subarray(1),/invalid binary/);
assert.deepEqual(prove(load(dir,40)),p);
console.log('PASS reloaded all 42 images, rejected eight damaged binaries');

const tiny=replay(1);
assert.deepEqual([tiny.committed,tiny.aborted,tiny.grants,tiny.replicaRxChecks],[16,48,64,384]);
const materialized=replay(20);
const {elapsedMs,...observed}=materialized;
const {elapsedMs:referenceMs,...reference}=require('./results.json').materialized;
assert.deepEqual(observed,reference);
console.log('PASS',observed.nodeRows,'node-rows,',observed.replicaRxChecks,'RX checks in',elapsedMs,'ms');
