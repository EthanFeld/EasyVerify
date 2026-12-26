'use strict';
// Both policies discharge the same local obligations with the same code.
// Keep compilation, I/O, the wrapper simulation and SAT out of both timers.
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const {compile} = require('./program');
const {prove} = require('./proof');

function medianMs(f) {
  const reps = [];
  f();
  for (let i=0; i<5; i++) {
    let n=0;
    const start=performance.now();
    do { f(); n++; } while (performance.now()-start < 25);
    reps.push((performance.now()-start)/n);
  }
  return +reps.sort((a,b) => a-b)[2].toFixed(4);
}
function compare(depth) {
  const tree=compile(depth,'ready');
  const compact=()=>prove(tree);
  const flat=()=>prove(tree,{},64,{flat:true});
  const proof=compact();
  const row = {depth, leaves:proof.leaves, nodes:proof.nodes,
    cases:proof.localCases, links:proof.linksChecked, templateMs:medianMs(compact)};
  if (depth <= 12) {
    const other=flat();
    assert.deepEqual(other.levels,proof.levels);
    assert.equal(other.rolesChecked,proof.nodes);
    assert.equal(other.linksChecked,proof.nodes-1);
    row.flatCases=other.localCases;
    row.flatMs=medianMs(flat);
  }
  return row;
}
const data = [3,6,9,12,16,20,24,32].map(compare);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({node:process.version, platform:process.platform, arch:process.arch,
    program:'ready', rows:64, batches:5, minimumBatchMs:25, data},null,2));
} else {
  console.table(data);
  console.log(process.version, process.platform, process.arch);
}
