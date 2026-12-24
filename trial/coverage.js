'use strict';
// Distinguish "rejected by a stronger contract" from an observed execution
// error. Count a concrete escape only when an independent trace disagrees.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {assemble,split,hex,listing}=require('../lib/isa');
const describe=w=>listing([w]).trim().replace(/^\d+\s+[a-f0-9]+\s+/,'');
const {check}=require('../lib/check');
const {prepare}=require('../lib/quick');
const {simulate}=require('../lib/sim');
const {reschedule}=require('../lib/reschedule');
const {publicCases,diff}=require('./common'),vectors=require('./private/vectors');
const counters=()=>({flips:0,malformed:0,agree:0,publicCaught:0,hiddenCaught:0,symbolicOnly:0});
const total=counters(),rows=[],escapes=[];
function test(words,patterns){
  for(const {read,tx,label,expected} of patterns){
    let reason;
    try{reason=diff(expected,simulate(words,tx,read,25000));}catch(err){reason=err.message;}
    if(reason)return {tx,label,reason};
  }
  return null;
}
for(const task of require('./private/corpus')){
  const input=assemble(task.source),out=reschedule(input).words;
  const publicVectors=publicCases.map(({tx,read})=>({tx,read,expected:task.trace(tx,read)}));
  const hidden=vectors(task), verify=prepare(input);
  const row=counters();
  for(let i=0;i<out.length;i++)for(let bit=0;bit<32;bit++){
    const changed=out.slice();changed[i]=(changed[i]^(1<<bit))>>>0;
    row.flips++;
    try{split(changed);}catch(e){row.malformed++;continue;}
    let mismatch=null;
    try{check(input,changed);}catch(e){mismatch=e.message;}
    const first=test(changed,publicVectors);
    if(mismatch===null){
      assert.equal(first,null);verify(changed);row.agree++;continue;
    }
    assert.throws(()=>verify(changed));
    if(first){row.publicCaught++;continue;}
    const v=test(changed,hidden);
    if(!v){row.symbolicOnly++;continue;}
    escapes.push({id:task.id,pc:i,bit,from:hex(out[i]),to:hex(changed[i]),
      before:describe(out[i]),after:describe(changed[i]),...v});
    row.hiddenCaught++;
  }
  for(const k of Object.keys(total))total[k]+=row[k];
  rows.push({id:task.id,...row});
}
assert.equal(total.flips,total.agree+total.malformed+total.publicCaught+total.hiddenCaught+total.symbolicOnly);
const report={total,rows,escapes};
console.table(rows);console.log(total,escapes.slice(0,2));
if(process.argv.includes('--write')){
  const dir=path.join(__dirname,'results');fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'coverage.json'),JSON.stringify(report,null,2)+'\n');
}
