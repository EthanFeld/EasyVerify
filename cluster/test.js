'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {compile} = require('./program');
const {prove,session} = require('./proof');
const {build,load} = require('./run');
const {simulate} = require('../lib/sim');

// Independently execute the compiled words in the existing cycle simulator.
// A relay gets a constant pair and an unrelated parent reply. Its outward
// vote, sent *before* that reply, must be right for every such combination.
for (const op of ['xor','or','and','ready']) {
  const tree = compile(3,op);
  const p = prove(tree);
  assert.equal(p.localCases,24);
  assert.deepEqual(prove(tree,{},64,{flat:true}).levels,p.levels);
  for (const [h,words] of tree.images.entries()) {
    for (let inputs=0;inputs<8;inputs++) for (const tx of [0,1,128,255]) {
      const run=simulate(words,tx,()=>inputs);
      assert.equal(run.fault,false);
      assert.equal(run.cycles,49);
      const left=(inputs>>1)&1, right=(inputs>>2)&1;
      const gate=op==='ready' ? (h===3?'and':'or') : op;
      const bit=gate==='and' ? left&&right : gate==='or' ? left||right : left!==right;
      for (let t=0;t<49;t++) {
        const up=h<3 && t>=8*h && t<8*h+6;
        const down=h>0 && t>=48-8*h && t<54-8*h;
        const mask=up?1:down?6:0;
        const data=up?(h?bit:tx&1):down?(h===3?bit:inputs&1):0;
        assert.equal(run.oe[t],mask);
        assert.equal(run.value[t]&mask, data?mask:0);
      }
      if (!h) assert.equal(run.rx[48],inputs&1);
    }
  }
}
console.log('PASS independent cycle simulation of 512 local cases');

// Specify asymmetric operations too. Swapping children must be observable.
for (let table=0;table<16;table++) {
  const tree=compile(1,'lut-'+table.toString(16));
  prove(tree);
  for (let i=0;i<4;i++) {
    const pins=((i>>1)<<1) | ((i&1)<<2);
    const root=simulate(tree.images[1],0,()=>pins);
    assert.equal(root.value[8], table & (1<<i) ? 6 : 0);
  }
}
const needs=compile(3,'lut-b88'); // Every active requester needs its partner.
prove(needs);
assert.throws(()=>prove({...needs,op:'lut-d88'}),/wrong upward/);
assert.throws(()=>prove({...needs,op:'lut-b8'}),/unknown/);
prove({...compile(3,'ready'),op:'lut-ee8'});
console.log('PASS all 16 binary gates and two independent mixed specifications');

const ready=compile(20,'ready');
const p=prove(ready,{},64,{deadline:20584});
assert.deepEqual([p.nodes,p.leaves,p.rolesChecked,p.localCases,p.linksChecked,p.period],
  [2097151,1048576,21,160,40,321]);
assert.equal(p.clusterTicksUpperBound,20584);
assert.throws(()=>prove(ready,{},64,{deadline:20583}),/deadline/);
assert.throws(()=>prove(ready,{},65),/burst length/);
assert.throws(()=>prove(ready,{},0),/burst length/);
assert.throws(()=>prove({...ready,op:'or'}),/wrong upward vote/);
assert.throws(()=>prove(ready,{skew:2}),/read|released tick/);
assert.throws(()=>prove(ready,{maxDelay:6}),/up read/);
assert.throws(()=>prove(ready,{margin:1}),/read|released tick/);
assert.throws(()=>prove(ready,{minDelay:5,maxDelay:4}),/budget/);
assert.throws(()=>prove(ready,{skew:0.25}),/budget/);
assert.throws(()=>prove(ready,{maxLag:8}),/budget/);
assert.throws(()=>compile(33,'and'),/depth/);
assert.throws(()=>compile(2,'ready'),/groups/);
assert.throws(()=>compile(32,'or',{margin:1}),/512/);
assert.equal(prove(compile(32,'xor')).leaves,4294967296);
const guard=prove(compile(20,'ready',{margin:1}),{margin:1});
assert.deepEqual([guard.period,guard.sampleSlack,guard.releasedTicks],[364,1,2]);
const repaired=compile(1,'xor',{maxDelay:6});
assert.equal(prove(repaired,{maxDelay:6}).period,19);
assert.throws(()=>prove(repaired,{maxDelay:7}),/up read/);
console.log('PASS depth, latency, count, guard, operation and deadline checks');

const incremental=session();
const first=incremental(ready);
assert.equal(first.evaluatedCases,160);
assert.throws(()=>{ first.levels[1].reads[0]=123; },TypeError);
assert.equal(incremental(ready,{},1).evaluatedCases,0);
assert.throws(()=>incremental(ready,{maxDelay:6}),/up read/);
assert.throws(()=>incremental(ready,{},64,{deadline:20583}),/deadline/);
const replacement=compile(20,'lut-e6'+'8'.repeat(18));
assert.throws(()=>incremental({...ready,op:replacement.op}),/wrong upward vote/);
const edit=incremental(replacement);
assert.deepEqual([edit.evaluatedCases,edit.reusedCases,edit.linksChecked],[8,152,40]);
replacement.images[2][3]^=1<<26;
assert.throws(()=>incremental(replacement),/wrong upward vote/);
console.log('PASS incremental change, 8 new cases, 152 reused, all 40 link checks rerun');

const base=compile(3,'ready');
let rejected=0;
function bad(h,i,mutate,reason) {
  const tree=structuredClone(base);
  tree.images[h][i]=mutate(tree.images[h][i]);
  assert.throws(()=>prove(tree),reason);
  rejected++;
}
bad(0,0,w=>w^(3<<20),/unsupported STEP/); // MSB instead of LSB
bad(0,0,w=>w|(1<<19),/unsupported STEP/); // rotation
bad(0,0,w=>w|(1<<9),/unsupported STEP/); // repeat
bad(0,0,w=>w|(1<<25),/upward vote/); // leaks onto unused P3
bad(0,2,w=>w|(1<<22),/HALT leaves/);
bad(0,2,w=>w&~(1<<16),/missing read/);
bad(1,1,w=>(w&~63)>>>0,/non-forward/);
bad(1,2,w=>(w|(1<<6))>>>0,/invalid or non-forward/);
bad(1,3,w=>w^(1<<26),/upward vote/); // one branch in one height
bad(1,6,w=>w^(1<<28),/wrong broadcast/);
bad(2,7,w=>w+1,/input-dependent/);
bad(3,1,w=>(w^(1<<28))>>>0,/pin read/);
bad(3,0,()=>0x40000001,/WAIT/);
bad(3,0,()=>-1,/invalid instruction/);
// One tick less drive with the same row length fails only at a link boundary.
const shortened=structuredClone(base);
shortened.images[0][0]--;
shortened.images[0][1]++;
assert.throws(()=>prove(shortened),/up read at 7/);
// A constant extra leaf tick would accumulate row skew on every restart.
const period=structuredClone(base);
period.images[0][2]++;
assert.throws(()=>prove(period),/different row periods/);
console.log('PASS',rejected+2,'rejected image mutations');

const root=path.join(__dirname,'../out/cluster');
fs.mkdirSync(root,{recursive:true});
const dir=fs.mkdtempSync(path.join(root,'test-'));
const report=build(dir,3,'ready',{},64);
fs.writeFileSync(path.join(dir,'report.json'),'{}');
assert.deepEqual(prove(load(dir,3,'ready')),report);
const leaf=path.join(dir,'h0.bin');
const data=fs.readFileSync(leaf);
data[2]^=0x40;
fs.writeFileSync(leaf,data);
assert.throws(()=>prove(load(dir,3,'ready')),/drive count|upward vote/);
fs.writeFileSync(leaf,data.subarray(1));
assert.throws(()=>load(dir,3,'ready'),/bad binary/);
console.log('PASS binary replay ignores the report and rejects modified and truncated files');
