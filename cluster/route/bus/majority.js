'use strict';
// Lane B watches the final return wire, not the leaf's RX register.
// The first two reads agree on two paths. Only the mixed path needs
// a third read. Every path reaches either start or silence at tick 32.
const assert=require('node:assert/strict');
const {assemble}=require('../../../lib/isa');
const {programs}=require('./programs');

function hardened() {
  const base=programs(true);
  const gate=assemble([
    'step 29 0 0',
    'branch 1 1 high',
    'branch 1 1 split',
    'step 302 0 0',             // 00x
    'halt',
    'high:',
    'branch 1 0 split',
    'branch 1 1 send',          // 111
    'send:',                    // 110 also falls through to send
    'step 30 0 1',
    '.times 8','step 30 0 1 lsb 1','.end',
    'step 30 1 1','step 1 0 0','halt',
    'split:',
    'branch 1 1 send',          // backward to the common, terminating tail
    'step 301 0 0','halt'
  ].join('\n'));
  const {period,levels}=base.proof;
  // Check the extra reads against the actual return pulse. All three
  // fit with aligned launches and a total 3..5 clocks of link latency.
  const [a,b]=levels[1].down;
  for (const t of [29,30,31]) assert(a<=t-5 && t-3<b);
  assert.equal(period,334);
  return {...base,tx:gate,b:base.b.map((image,i)=>i>=3 && i<=6?gate:image)};
}
module.exports={hardened};
