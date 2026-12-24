'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {assemble}=require('../lib/isa'),{check}=require('../lib/check'),{simulate}=require('../lib/sim');
const {normalize,reschedule}=require('../lib/reschedule'),{optimize}=require('../lib/optimizer');
const {diff}=require('./common'),{median,sum}=require('./stats');
const selected=new Set(require('./search-tasks').tasks.map(t=>t.id));
const hardware=process.argv.includes('--rtl');
const cases=[],rows=[];
const corpus=require('./private/corpus');
const generated=require('./private/holdout')();
const seen=new Set();
let software=0;
for(const t of [...corpus,...generated]){
  const group=t.id.startsWith('T')?'development':selected.has(t.id)?'searchTrial':'holdout';
  assert(!seen.has(t.id));seen.add(t.id);
  const input=assemble(t.source),witness=assemble(t.witness),simple=optimize(input,'peephole').words;
  const reference=optimize(witness,'peephole').words;
  const goal=t.goal??reference.length;
  check(input,reference);check(input,simple);check(input,normalize(input));
  const legacy=optimize(input,'search').words;
  check(input,legacy);
  const x=reschedule(input),words=x.words;
  assert.equal(x.previous,legacy.length);assert(words.length<=legacy.length);
  const row={group,id:t.id,expanded:input.length,goal,simple:simple.length,legacy:legacy.length,
    compact:words.length,normalized:x.normalized};
  rows.push(row);
  for(const [tx,read] of [[0x81,()=>0],[0x6e,()=>15],[0x35,t=>(t*13+3)&15],[0xda,t=>(t^(t>>2))&15]]){
    const expected=t.trace?t.trace(tx,read):simulate(witness,tx,read);
    assert.equal(diff(expected,simulate(words,tx,read)),null,t.id);
    software++;
    if(hardware&&words.length<=64)cases.push({name:t.id,words,tx,...expected});
  }
}
const groups={};
for(const group of ['development','searchTrial','holdout']){
  const a=rows.filter(row=>row.group===group);
  const result={count:a.length,improved:a.filter(r=>r.compact<r.legacy).length,
    rescued:a.filter(r=>r.compact<=64&&r.legacy>64).length};
  for(const k of ['simple','legacy','compact']){
    result[k]={words:sum(a.map(r=>r[k])),median:median(a.map(r=>r[k])),
      fit:a.filter(r=>r[k]<=64).length,metGoal:a.filter(r=>r[k]<=r.goal).length};
  }
  groups[group]=result;
}
const report={groups,software};
if(hardware)report.rtl=require('../test/cosim')(cases);
console.log(JSON.stringify(report,null,2));
if(process.argv.includes('--write')){
  const dir=path.join(__dirname,'results');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'quality.json'),JSON.stringify({...report,rows},null,2)+'\n');
}
