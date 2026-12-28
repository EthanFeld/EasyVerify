'use strict';
// Regression pairs intentionally bypass the optimizer. A malformed test
// image or unsatisfiable precondition must never count as a counterexample.
const assert=require('node:assert/strict');
const {work}=require('../../cluster/fabric/tools');
const {assemble,loop}=require('../../lib/isa');
const {simulate}=require('../../lib/sim');
const {models,solve}=require('./prove');
const {product}=require('./product');

function pair(name,source,candidate) {
  const words=typeof candidate==='string'?assemble(candidate):candidate;
  const bytes=Buffer.alloc(4*words.length);
  words.forEach((w,i)=>bytes.writeUInt32LE(w,4*i));
  return {name,source,bytes};
}
const graph=p=>product(p.source,p.bytes).nodes;

// Both hold boundaries matter. The one sample belongs on the first tick.
const hold='step 511 4 3 od 0 p3\nstep 3 4 3 od\nhalt';
const tiled='step 512 4 3 od 0 p3\nstep 2 4 3 od\nhalt';
const split=pair('retile',hold,tiled);
assert.deepEqual(graph(split).map(n=>[n.a,n.b,n.length]),
  [[0,0,511],[0,511,1],[1,0,2],[0,0,1]]);

// The repeat count must survive the full inclusive WAIT on every trip.
const body='step 1 2 3 msb 1 p3\nwait 1 0 65536\nstep 512 0 3 lit 0 p1';
const expanded='.times 16\n'+body+'\n.end\nhalt';
const words=assemble(body+'\nhalt');
words[2]=loop(words[2],3,16);
const repeated=pair('repeat-wait',expanded,words);
assert.deepEqual(graph(repeated).filter(n=>n.length===65536).map(n=>n.r),
  [0,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1]);

// Rotation may move between two literal issues, but moving it across an
// LSB drive is observable even if the final orientation is unchanged.
const cycle='top:\nstep 2 0 1 lit 1\nstep 1 2 1 lit 0\nbranch 3 1 top\nhalt';
const moved='top:\nstep 2 0 1 lit 0\nstep 1 2 1 lit 1\nbranch 3 1 top\nhalt';
const inverse=moved.replace('branch 3 1','branch 3 0');
const live=pair('retimed-cycle',cycle,moved);
assert.equal(graph(live).length,4);
// P3 held high keeps the original in the loop. The mutant exits immediately.
assert.throws(()=>simulate(assemble(cycle),0,()=>8,32),/cycle bound/);
assert.equal(simulate(assemble(inverse),0,()=>8,32).cycles,5);

const bad=[
  pair('missing-sample',hold,tiled.replace(' p3','')),
  pair('late-sample',hold,'step 512 4 3 od\nstep 2 4 3 od 0 p3\nhalt'),
  pair('wrong-sample-pin',hold,tiled.replace('p3','p2')),
  pair('short-wait',expanded,words.map((w,i)=>i===1?w^1:w)),
  pair('wrong-wait-pin',expanded,words.map((w,i)=>i===1?w^(1<<28):w)),
  pair('wrong-branch-pin',cycle,moved.replace('branch 3','branch 2')),
  pair('early-exit',cycle,inverse),
  pair('late-rotation',cycle.replace('2 1 lit','2 1 lsb'),moved.replace('2 1 lit','2 1 lsb'))
];
assert.throws(()=>graph(pair('wrong-span',expanded,words.map((w,i)=>i===2?w^(1<<14):w))),
  /control mismatch/);
assert.throws(()=>graph(pair('lost-rotation',cycle,moved.replace('lit 1','lit 0'))),
  /rotation or age mismatch/);
assert.throws(()=>graph(pair('lost-cycle',cycle,moved.replace('branch 3 1 top','branch 3 1 exit\nexit:'))),
  /control mismatch/);

const dir=work('translation-tests');
models(dir);
const good=[split,repeated,live];
solve(dir,good);
solve(dir,bad,true);
console.log('PASS translation regressions,',good.length,'equivalent pairs,',
  bad.length,'solver counterexamples and 3 graph rejections');
