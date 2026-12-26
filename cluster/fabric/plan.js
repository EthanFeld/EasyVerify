'use strict';
// Conditional cost of the generated island FSM and an atomic AND tree.
// Evaluate one verified island description irrespective of replica count.
const {prove} = require('../proof');

function plan(tree,model,{rows,logGroups,extra,slowestNs,sinkNs,rowWait=0,sinkWait=0}) {
  const p = prove(tree,model,rows);
  const natural = n=>Number.isSafeInteger(n) && n>=0;
  if (![rows,logGroups,extra,slowestNs,sinkNs,rowWait,sinkWait].every(natural) ||
      !slowestNs || !sinkNs || p.depth+logGroups>30 || logGroups>28)
    throw Error('bad clock, count or topology');
  if (extra+3<p.model.minDelay || extra+3>p.model.maxDelay)
    throw Error('link outside verified model');

  // The loader shifts one byte per seven cycles in parallel on all nodes.
  // Local batch overhead is REFILL 7, launch & completion 7, COUNT 3, SEND 1.
  // Per row, ACCEPT + PUSH cost 8, execution costs P, RX readback costs 3.
  const bootCycles = 28 * Math.max(...p.levels.map(l=>l.words));
  const batchCycles = 18 + rows*(p.period+11);
  const withInput = batchCycles + rows*rowWait;
  // Bound time from release (first) or the previous root transfer (later).
  // Two source clocks for ACK are allowed even if computation overlaps it.
  // Three sink clocks to present and one to sample on the next edge.
  const first = (bootCycles+withInput)*slowestNs;
  const next = (2+withInput)*slowestNs;
  const firstNs = first+(4+sinkWait)*sinkNs;
  const nextNs = next+(4+sinkWait)*sinkNs;
  if (![firstNs,nextNs].every(natural)) throw Error('time exceeds safe integer range');
  // The first sampled arrival cannot precede the start of the interval.
  // Give the last producer the whole interval. No sink stalls are charged
  // after all mailboxes are visible. Use exact ceiling division.
  const skewLimit = Number((BigInt(Math.max(first,next))+BigInt(sinkNs)-1n)/BigInt(sinkNs))+4;
  if (skewLimit>=0x7fffffff) throw Error('arrival limit too wide');
  const groups = 2**logGroups;
  return {groups,leaves:groups*p.leaves,wrappers:groups*p.nodes,joins:groups-1,
    localCases:p.localCases,linkContracts:p.linksChecked,joinLevels:logGroups,
    rows,period:p.period,bootCycles,batchCycles,firstNs,nextNs,skewLimit};
}

if (require.main===module) {
  const path = require('node:path');
  const {generate} = require('./profile');
  const {load} = require('../run');
  const dir=path.join(__dirname,'../../out/fabric/plan');
  generate(dir,2,'or',{},64);
  const binary=load(dir,2,'or');
  console.log('Conditional estimates for 4-leaf groups, 10 ns clocks and no stalls');
  console.table([1,2,8,18].map(logGroups=>plan(binary,{},
    {rows:64,logGroups,extra:2,slowestNs:10,sinkNs:10})));
}
module.exports = {plan};
