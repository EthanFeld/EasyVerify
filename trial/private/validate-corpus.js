'use strict';
const assert = require('node:assert/strict');
const {assemble} = require('../../lib/isa');
const {optimize} = require('../../lib/optimizer');
const {check} = require('../../lib/check');
const {simulate} = require('../../lib/sim');
const corpus = require('./corpus');

function selfTest() {
  const summary=[];
  for (const t of corpus) {
    const src=assemble(t.source), witness=assemble(t.witness);
    const packed=optimize(witness,'peephole').words;
    const simple=optimize(src,'peephole').words;
    assert(packed.length<=t.goal && t.goal<=64);
    for(const program of [witness,packed,simple]) check(src,program);
    let cases=0, faults=0, cycles=0;
    function test(tx,read) {
      const expected=t.trace(tx,read);
      for(const words of [src,packed]) {
        const observed=simulate(words,tx,read);
        for(const k of ['value','oe','rx','pins']) {
          assert.deepEqual([...observed[k]],expected[k],t.id+' '+k);
        }
        for(const k of ['cycles','fault','txFinal']) {
          assert.equal(observed[k],expected[k],t.id+' '+k);
        }
      }
      cases++; cycles+=expected.cycles;
      if(expected.fault) faults++;
    }
    for(let tx=0;tx<256;tx++) {
      test(tx,()=>tx&15);
      test(tx,t=>(t%2)?0:15);
      let state=tx+12345;
      const seq=Array.from({length:2048},()=>{
        state=(Math.imul(state,1103515245)+12345)>>>0;
        return state>>>28;
      });
      test(tx,t=>seq[t]);
    }
    assert(faults<cases && (faults>0)===t.source.includes('wait '));
    summary.push({id:t.id,source:src.length,simple:simple.length,witness:packed.length,goal:t.goal,cases,faults,cycles});
  }
  return summary;
}
if(require.main===module) console.table(selfTest());
module.exports=selfTest;
