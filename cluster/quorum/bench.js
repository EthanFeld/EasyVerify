'use strict';
// Count and time the same binary and edge checks with and without proof reuse.
// Compilation, binary I/O, simulation, and the solver are outside both timers.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {compile}=require('./program');
const {prove}=require('./proof');
const {trial}=require('./trial');
const {replay}=require('./replay');

function time(check) {
  const samples=[];
  check();
  for (let i=0;i<5;i++) {
    const start=performance.now();
    let n=0;
    do { check(); n++; } while (performance.now()-start<40);
    samples.push(+((performance.now()-start)/n).toFixed(4));
  }
  return samples.sort((a,b)=>a-b);
}
function compare(depth) {
  const input=compile(depth);
  const shared=()=>prove(input), expanded=()=>prove(input,{},{flat:true});
  const p=shared();
  const {shards,nodes,rolesChecked,localCases,linksChecked,flatCases,flatLinks}=p;
  const row={depth,shards,nodes,rolesChecked,localCases,linksChecked,flatCases,flatLinks};
  row.sharedMs=time(shared);
  if (depth<=13) {
    const f=expanded();
    assert.equal(f.localCases,flatCases);
    assert.equal(f.linksChecked,flatLinks);
    assert.equal(f.rolesChecked,nodes);
    assert.deepEqual(f.levels,p.levels);
    row.expandedMs=time(expanded);
  }
  return row;
}
function measure() {
  const data=[3,6,9,12,13,16,20,30,40].map(compare);
  const p=prove(compile(40));
  const {pairs,maxSubtrees,distinctTargets}=trial(p);
  const compact={depth:40,singleVoteAborts:pairs.length,distinctTargets,maxSubtrees,
    firstPair:pairs[0],ms:time(()=>trial(p))};
  return {node:process.version,platform:process.platform,arch:process.arch,rows:64,
    batches:5,minimumBatchMs:40,data,compact,materialized:replay(20)};
}
if (require.main===module) {
  const report=measure();
  console.table(report.data.map(r=>({shards:r.shards,cases:r.localCases,links:r.linksChecked,
    sharedMs:r.sharedMs[2],expandedCases:r.flatCases,expandedMs:r.expandedMs?.[2]??'-'})));
  console.log(report.compact, report.materialized);
  if (process.argv.includes('--save'))
    fs.writeFileSync(path.join(__dirname,'results.json'),JSON.stringify(report,null,2)+'\n');
}
module.exports={measure};
