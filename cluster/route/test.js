'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {work}=require('../fabric/tools');
const {compile}=require('./program');
const {prove}=require('./proof');
const {allocate,certify,phase,build,replay,examples}=require('./calendar');

const ops=['grant','prefix','prefix-and','prefix-or','prefix-xnor'];
for(let d=1;d<=32;d++) for(const op of ops) {
  const tree=compile(d,op), r=prove(tree);
  assert.deepEqual([r.rolesChecked,r.linksChecked,r.localCases],
    [d+1,2*d,op==='grant'?16*d-4:8*d]);
  assert.deepEqual([r.leaves,r.nodes,r.period,r.clusterTicksUpperBound],
    [2**d,2**(d+1)-1,16*d+1,(16*d+1)*64+2*d]);
  assert.equal(r.levels.reduce((sum,l)=>sum+l.copies,0),r.nodes);
  assert(r.levels.every(l=>l.words<=64 && l.period===r.period));
  if(op==='grant') {
    assert.equal(r.cyclicServiceBoundRows,2**d);
    assert.deepEqual(r.phase,{earliest:-8*d-6,latest:1-d,offset:1-d});
  } else assert.equal(r.identity,Number(op==='prefix-and'||op==='prefix-xnor'));
}
for(const d of [0,1.5,33]) assert.throws(()=>compile(d),/depth/);
assert.throws(()=>compile(32,'grant',{maxDelay:6}),/exceeds 512/);
assert.throws(()=>compile(2,'subtract'),/unsupported/);
assert.throws(()=>prove({...compile(2,'prefix'),op:'prefix-or'}),/wrong child outputs/);
assert.throws(()=>prove(compile(2,'prefix'),{},1,{phaseOffset:-1}),/scan has no phase/);
console.log('PASS all 5 operations at depths 1..32 and mismatched specifications');

// Independently enumerate relative launch edges and link delays, testing
// when the received priority can still belong to the preceding or next row.
function safe(offset,r) {
  const {skew,minDelay,maxDelay,margin}=r.model;
  for(const h of r.levels.slice(1)) {
    const delta=(r.depth-h.height)*skew;
    for(let shift=-delta;shift<=delta;shift++) for(let lag=minDelay;lag<=maxDelay;lag++) {
      const age=h.phaseRead+shift-lag-offset;
      if(age<margin || age>=r.period-margin) return false;
    }
  }
  return true;
}
for(const model of [{},{maxDelay:6},{margin:1},{maxDelay:3,skew:0},
                    {maxDelay:8,skew:3,margin:2}]) {
  const t=compile(3,'grant',model), r=prove(t,model,11);
  const {earliest,latest}=r.phase;
  for(let edge=-r.period;edge<=r.period;edge++)
    assert.equal(safe(edge,r),edge>=earliest && edge<=latest);
  for(const phaseOffset of [earliest,latest])
    assert.equal(prove(t,model,11,{phaseOffset}).phase.offset,phaseOffset);
  for(const phaseOffset of [earliest-1,latest+1,latest-0.25])
    assert.throws(()=>prove(t,model,11,{phaseOffset}),/unsafe phase/);
  const deadline=r.clusterTicksUpperBound;
  prove(t,model,11,{deadline});
  assert.throws(()=>prove(t,model,11,{deadline:deadline-1}),/deadline/);
}
const base=compile(2);
assert.throws(()=>prove(base,{},2,{phaseOffset:0}),/unsafe phase/);
assert.throws(()=>prove(base,{maxDelay:6}),/outside guarded drive/);
assert.throws(()=>prove(base,{minDelay:2}),/link budget/);
assert.throws(()=>prove(base,{},65),/burst length/);
assert.throws(()=>prove(base,{},1,{phaseOfset:-1}),/unknown proof option/);
console.log('PASS phase windows, accumulated skew, guard margins and deadlines');

// Check every sliding service window directly for small calendars. Include
// the wrap point and windows spanning a 32-bit controller rollover.
function checkWindows(c,needs) {
  const bounds=needs.flatMap(({count,every})=>Array(count).fill(every));
  const last=bounds.map(()=>-1);
  for(let row=0;row<2*c.period;row++) {
    const client=phase(c,row);
    assert(client>=0 && client<2**c.depth);
    assert.equal(phase(c,2**32-c.period+row),client);
    if(client<last.length) last[client]=row;
    for(const [i,bound] of bounds.entries())
      assert(row-last[i]<bound,'missed service window for client '+i);
  }
}
let accepted=0,overloaded=0;
const periods=[2,4,8,16,32];
for(let a=1;a<=5;a++) for(let b=1;b<=5;b++)
  for(const x of periods) for(const y of periods) {
    const needs=[{count:a,every:x},{count:b,every:y}];
    if(a*y+b*x>x*y) {
      assert.throws(()=>allocate(4,needs),/overloaded/);
      overloaded++;
      continue;
    }
    const c=certify(4,needs,allocate(4,needs).reverse());
    assert.equal(c.clients,a+b);
    assert.equal(c.used,a/x+b/y);
    checkWindows(c,needs);
    accepted++;
  }
const {needs}=examples.sensors, blocks=allocate(2,needs);
const sensors=certify(2,needs,blocks);
assert.deepEqual(Array.from({length:8},(_,r)=>phase(sensors,r)),[0,1,0,2,0,1,0,3]);
checkWindows(sensors,needs);
const collision=structuredClone(blocks);
collision.find(b=>b.first===1).offset=2; // 2 mod 4 overlaps 0 mod 2
assert.throws(()=>certify(2,needs,collision),/colliding/);
assert.throws(()=>certify(2,needs,blocks.slice(0,2)),/missing client/);
assert.throws(()=>certify(2,needs,[{...blocks[0],stride:4},...blocks.slice(1)]),/requested interval/);
assert.throws(()=>allocate(2,[{count:5,every:8}]),/capacity/);
assert.throws(()=>allocate(2,[{count:1,every:3}]),/power-of-two/);
assert.throws(()=>phase(sensors,-1),/nonnegative/);
// Omitting the last reservation leaves client 2 without a guaranteed slot.
assert.throws(()=>checkWindows({...sensors,blocks:blocks.slice(0,2)},needs),/missed service window/);
const maximum=[{count:2**32,every:2**32}];
const large=certify(32,maximum,allocate(32,maximum));
assert.equal(large.blocks.length,1);
for(const r of [2**31,2**32-1,2**32,2**32+1]) assert.equal(phase(large,r),r%2**32);
console.log('PASS',accepted,'calendars checked,',overloaded,'overloads rejected, collisions and wrap');

const cwd=work('route-test');
for(const [name,{depth,op='grant',needs:policy}] of Object.entries(examples)) {
  const args=[path.join(cwd,name),depth,op,policy];
  const original=build(...args);
  assert.deepEqual(replay(...args),original);
  if(op==='grant') assert(!('cyclicServiceBoundRows' in original));
  if(name==='million') {
    assert.equal(original.calendar.clients,1048576);
    assert.equal(original.calendar.blocks.length,5);
  }
}
const dir=path.join(cwd,'sensors'), check=()=>replay(dir,2,'grant',needs);
const report=path.join(dir,'report.json'), saved=fs.readFileSync(report);
try {
  fs.writeFileSync(report,'{"approved":true}');
  assert.deepEqual(check().calendar,sensors);
} finally { fs.writeFileSync(report,saved); }
let mutations=0;
function reject(name,change,why) {
  const file=path.join(dir,name), original=fs.readFileSync(file);
  try {
    fs.writeFileSync(file,change(Buffer.from(original)));
    assert.throws(check,why);
    mutations++;
  } finally { fs.writeFileSync(file,original); }
}
function flip(h,pc,bit,why) {
  reject('h'+h+'.bin',b=>{
    b[pc*4+(bit>>3)]^=1<<(bit%8);
    return b;
  },why);
}
flip(0,0,20,/upward vote/);        // Disconnect TX from P0
flip(0,2,16,/missing read/);       // Skip receive
flip(1,1,27,/wrong child outputs/); // Invert P3 priority
flip(1,4,26,/wrong summary/);      // Report busy for two idle children
flip(1,4,0,/input-dependent/);     // One shorter branch
flip(1,7,27,/wrong child outputs/); // Spurious grant
flip(2,1,28,/reordered pin/);      // P2 in place of P3
reject('h0.bin',b=>{
  b[0]--; b[4]++; // Shorten first pulse while preserving the period
  return b;
},/outside guarded drive/);
reject('h2.bin',b=>b.subarray(0,b.length-1),/bad binary/);
reject('blocks.json',()=>JSON.stringify(collision),/colliding/);
reject('priority.sv',b=>b.toString().replace('if (commit)','if (!commit)'),/controller differs/);
check();
console.log('PASS three builds replayed and',mutations,'altered artifacts rejected');
