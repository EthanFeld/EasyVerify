'use strict';
// Command-line gate used by both participants. Access boundaries rely on
// participant instructions, not OS permissions. Logs are append-only in normal use.
const fs=require('node:fs'),path=require('node:path');
const {attempts,limitMs,design,evaluate,publicCases}=require('./common');
const {assemble}=require('../lib/isa'),{optimize}=require('../lib/optimizer');
const {tasks,schedule,submit,listing}=require('./search-tasks');
const [who,op,input]=process.argv.slice(2);
if(!['C','D'].includes(who)||!['start','view','next','try','auto'].includes(op))throw Error('Use C or D and start, view, next, auto or try');
const dir=path.join(__dirname,'sessions');
fs.mkdirSync(dir,{recursive:true});
const file=path.join(dir,who+'.jsonl');
const logs=fs.existsSync(file)?fs.readFileSync(file,'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse):[];
const sequence=schedule;
let index=logs.filter(e=>e.event==='open').length-1;
const record=o=>fs.appendFileSync(file,JSON.stringify(o)+'\n');
if(logs.at(-1)?.event==='done'){console.log('All 12 tasks complete.');process.exit();}
if(index===-1&&op!=='start')throw Error('Use start first');
if(op==='next'){
  const last=logs.findLast(e=>e.event==='open');
  record({event:'close',id:last.id,utcMs:Date.now(),elapsedMs:Date.now()-last.utcMs});
  index++;
  if(index===sequence.length){
    record({event:'done',utcMs:Date.now()});
    console.log('All 12 tasks complete.');process.exit();
  }
}
const fresh=index===-1||op==='next';
if(index===-1)index=0;
const {id,auto}=sequence[index], task=tasks.find(t=>t.id===id), symbolic=true, available=who===auto;
const count=logs.filter(e=>e.id===id&&e.event==='try').length;
const now=Date.now(),start=fresh?now:logs.findLast(e=>e.event==='open').utcMs;
if(fresh)record({event:'open',id,utcMs:start,symbolic,available});
if(op!=='try'&&op!=='auto'){
  const raw=assemble(task.source), size=optimize(raw,'peephole').words.length;
  console.log((index+1)+'/12 '+id+' '+task.name+' | '+(available?'AUTO AVAILABLE':'MANUAL')+' | goal <= '+task.goal+' words incl HALT | raw '+raw.length+' | packed '+size);
  console.log(task.description);
  console.log(task.source.trim().split(/\r?\n/).map(s=>s.split(';')[0].trim()).filter(Boolean)
    .map(s=>s.replace(/^step /,'').replace(/ lit 0 -$/,'').replace(/ -$/,'')).join(' | '));
  console.log('Bare numeric rows mean STEP. Elapsed '+(now-start)+' ms. '+(attempts-count)+' tries left.');
}else{
  const automatic=op==='auto';
  if(automatic&&!available)throw Error('No auto on this task');
  if(!automatic&&!input)throw Error('Supply one assembly string with | separating lines.');
  if(count>=attempts){console.log('No tries left, use next.');process.exit();}
  const source=automatic?null:input.split('|').map(x=>x.trim().replace(/^(\d)/,'step $1')).join('\n')+'\n';
  const result=submit(task,source,automatic);
  const completed=Date.now();
  const elapsedMs=completed-start;
  const eligible=elapsedMs<=limitMs;
  record({event:'try',id,utcMs:completed,elapsedMs,eligible,symbolic,automatic,source,...result,serviceMs:completed-now});
  console.log(id+' attempt '+(count+1)+'/'+attempts+' scored at '+(elapsedMs/1000)+' s'+(eligible?'':' OUT OF TIME (use next)'));
  if(result.error)console.log(result.error);
  else{
    console.log(result.words.length+'/'+task.goal+' words | public '+result.publicPassed+'/'+publicCases.length+(result.firstFailure?' | '+result.firstFailure:''));
    if(automatic&&!result.sizeOK)console.log(listing(result.words));
    if(symbolic)console.log(result.mismatch||'Symbolic equivalence passed');
  }
}
