'use strict';
// Replay the original attempts. Only timestamps come from the participants.
// Rebuild every image, recheck the public and hidden results, retain failures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {assemble}=require('../lib/isa'),{simulate}=require('../lib/sim');
const {check}=require('../lib/check'),cosim=require('./frozen/test/cosim');
const {design,limitMs,attempts,evaluate,diff}=require('./common');
const {stats,sum}=require('./stats');
const makeVectors=require('./private/vectors');
const search=process.argv[2]==='search';
if(!['search','feedback'].includes(process.argv[2]))throw Error('Usage: node trial/score.js feedback|search [--rtl] [--write]');
require(search?'./search-freeze':'./freeze');
const frozen=require(search?'./search-freeze.json':'./freeze.json');
const experiment=search?require('./search-tasks'):null;
const tasks=search?experiment.tasks:require('./private/corpus');
const schedule=search?experiment.schedule:design();
const hardware=process.argv.includes('--rtl');
const cases=[],pairs=[],replays=[],participants={};
for(const who of search?'CD':'AB'){
  const events=fs.readFileSync(path.join(__dirname,'sessions',who+'.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(events.at(-1).event,'done');
  assert.deepEqual(events.filter(e=>e.event==='open').map(e=>e.id),schedule.map(s=>s.id));
  assert.deepEqual(events.filter(e=>e.event==='close').map(e=>e.id),schedule.map(s=>s.id));
  let previous=frozen.utcMs;
  for(const event of events){assert(event.utcMs>=previous);previous=event.utcMs;}
  participants[who]=events;
}
let hiddenCases=0,hiddenRuns=0,rtlImages=0;
for(const entry of schedule){
  const id=entry.id, t=tasks.find(t=>t.id===id), ref=assemble(t.source);
  const vectors=makeVectors(t);
  assert.equal(new Set(vectors.map(v=>v.tx)).size,256);
  for(const v of vectors)assert.equal(diff(v.expected,simulate(ref,v.tx,v.read)),null,id+' '+v.label);
  const pair={id,goal:t.goal,hidden:vectors.length};
  hiddenCases+=vectors.length;
  for(const [who,events] of Object.entries(participants)){
    const arm=who===(search?entry.auto:entry.feedback)?'treatment':'control';
    const log=events.filter(e=>e.id===id);
    const start=log[0],end=log.at(-1),tries=log.filter(e=>e.event==='try');
    assert.equal(start.event,'open');assert.equal(end.event,'close');
    assert.equal(search?start.available:start.symbolic,arm==='treatment');
    assert(tries.length<=attempts);
    let winner=null;
    for(const [j,e] of tries.entries()){
      const label=id+'-'+who+'-'+(j+1);
      assert.equal(e.utcMs-start.utcMs,e.elapsedMs);
      assert.equal(e.eligible,e.elapsedMs<=limitMs);
      assert.equal(e.symbolic,search||arm==='treatment');
      if(search)assert.equal(e.automatic,arm==='treatment'&&j===0);
      const r=search?experiment.submit(t,e.source,e.automatic):evaluate(t,e.source,e.symbolic);
      for(const k of ['error','words','sizeOK','publicPassed','firstFailure','proof','mismatch'])assert.deepEqual(r[k],e[k],label+' '+k);
      const item={label,id,who,arm,index:j+1,ms:e.elapsedMs,eligible:e.eligible,automatic:!!e.automatic,
        words:r.words?.length??null,publicPassed:r.publicPassed??0,error:r.error??null,
        symbolicError:null,hiddenFailures:0,firstHiddenFailure:null,scored:false};
      if(r.words){
        try{check(ref,r.words);}catch(err){item.symbolicError=err.message;}
        const fit=r.words.length<=64;
        if(fit)rtlImages++;
        for(const v of vectors){
          let observed,reason;
          try{
            observed=simulate(r.words,v.tx,v.read,100000);
            reason=diff(v.expected,observed);
          }catch(err){reason=err.message;}
          hiddenRuns++;
          if(reason){
            item.hiddenFailures++;
            item.firstHiddenFailure??={case:v.label,reason};
          }
          // Incorrect programs are also replayed. For a mismatch compare RTL
          // with the candidate interpreter, not with a known-different oracle.
          if(hardware&&fit&&observed){
            const expected=reason?observed:v.expected;
            cases.push({name:label+' '+v.label,words:r.words,tx:v.tx,...expected});
          }
        }
        item.scored=!!(r.sizeOK&&r.publicPassed===4&&!item.symbolicError&&!item.hiddenFailures&&e.eligible);
      }
      if(item.scored&&!winner)winner=item;
      replays.push(item);
    }
    pair[arm]={who,tries:tries.length,index:winner?.index??null,ms:winner?.ms??null,
      words:winner?.words??null,serviceMs:sum(tries.map(e=>e.serviceMs)),closeMs:end.elapsedMs};
  }
  pairs.push(pair);
}
const report={experiment:search?'search':'feedback',limitMs,attempts,hiddenCases,hiddenRuns,rtlImages,
  perParticipantMs:Object.fromEntries(Object.entries(participants).map(([k,v])=>[k,v.at(-1).utcMs-v[0].utcMs])),
  stats:stats(pairs),pairs,replays};
if(hardware)report.rtl=cosim(cases);
if(process.argv.includes('--write')){
  fs.mkdirSync(path.join(__dirname,'results'),{recursive:true});
  fs.writeFileSync(path.join(__dirname,'results',report.experiment+'.json'),JSON.stringify(report,null,2)+'\n');
}
console.table(pairs.map(p=>({id:p.id,goal:p.goal,control:p.control.ms,treatment:p.treatment.ms,
  controlTries:p.control.tries,treatmentTries:p.treatment.tries})));
console.log({...report,pairs:undefined,replays:undefined});
