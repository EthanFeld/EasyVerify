'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {step,loop,wait,branch,halt,assemble,split}=require('../lib/isa');
const {check}=require('../lib/check'),{prepare,quickCheck}=require('../lib/quick');
const {reschedule}=require('../lib/reschedule');
const {optimize}=require('../lib/optimizer');
const {median}=require('./stats');
const {performance}=require('node:perf_hooks');
const all=[...require('./private/corpus'),...require('./private/holdout')()];
const timed=new Set([...require('./private/corpus'),...require('./search-tasks').tasks].map(t=>t.id));
const group=all.filter(t=>timed.has(t.id)).map(t=>{
  const input=assemble(t.source),image=reschedule(input).words;
  return {id:t.id,input,image,validate:prepare(input)};
});
function suite(){
  const summary={pairs:0,accepted:0,rejected:0,mutations:0,malformed:0,validMutationRejected:0,unchangedMeaning:0};
  function compare(input,output,prepared,kind){
    function result(fn){try{return fn();}catch(e){return false;}}
    const old=result(()=>check(input,output));
    const current=result(()=>prepared(output));
    assert.deepEqual(current,old,JSON.stringify({input,output}));
    if(kind==='positive')assert(old);
    if(kind==='negative')assert(!old);
    if(kind==='mutation'){
      summary.mutations++;
      if(old)summary.unchangedMeaning++;
      else if(result(()=>split(output)))summary.validMutationRejected++;
      else summary.malformed++;
    }
    summary.pairs++;summary[old?'accepted':'rejected']++;
  }
  for(const t of all){
    const input=assemble(t.source),prepared=prepare(input);
    const witness=optimize(assemble(t.witness),'peephole').words;
    compare(input,input,prepared,'positive');
    compare(input,witness,prepared,'positive');
    if(!timed.has(t.id))continue;
    const image=group.find(e=>e.id===t.id).image;
    compare(input,image,prepared,'positive');
    for(let i=0;i<image.length;i++)for(let b=0;b<32;b++){
      const mutant=image.slice();mutant[i]=(mutant[i]^(1<<b))>>>0;
      compare(input,mutant,prepared,'mutation');
    }
  }
  let seed=0x29cd4b83;
  function draw(n){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)%n;}
  for(let i=0;i<1000;i++){
    const input=[],image=[];
    if(i%3===0){input.push(branch(2,1,1));image.push(input[0]);}
    for(let j=0;j<3;j++){
      const body=[],width=1+draw(8),n=2+draw(15);
      for(let x=0;x<width;x++){
        if(x+1<width&&draw(5)===0)body.push(wait(draw(4),draw(2),1+draw(65536)));
        else body.push(step(1+draw(512),draw(16),draw(16),draw(4),draw(2),draw(5)));
      }
      for(let k=0;k<n;k++)input.push(...body);
      image.push(...body.slice(0,-1),loop(body.at(-1),width,n));
    }
    input.push(halt);image.push(halt);
    const prepared=prepare(input);
    compare(input,image,prepared,'positive');
    for(let j=0;j<8;j++){
      const mutant=image.slice(),pos=draw(mutant.length);
      mutant[pos]=(mutant[pos]^(1<<draw(32)))>>>0;
      compare(input,mutant,prepared,'mutation');
    }
  }
  // Accumulated holds longer than 2^31 in the packed numeric representation,
  // deadline and branch differences, unchanged sample values at distinct ticks.
  const long=[...Array(511).fill(loop(step(512,1,1),1,16)),halt];
  const short=long.slice();short[510]--;
  const edges=[
    [long,long,true],[long,short,false],
    [[wait(3,1,65536),halt],[wait(3,1,65535),halt],false],
    [[branch(0,1,0),halt],[branch(1,1,0),halt],false],
    [[branch(0,1,0),halt],[branch(0,1,1),halt],false],
    [[step(2,0,0,0,0,1),halt],[step(1,0,0),step(1,0,0,0,0,1),halt],false],
    [[step(1,0,0,0,1),wait(1,0,2),step(1,0,0),halt],
     [step(1,0,0),wait(1,0,2),step(1,0,0,0,1),halt],false]
  ];
  for(const [a,b,ok] of edges)compare(a,b,prepare(a),ok?'positive':'negative');
  return summary;
}
function bench(){
  const methods={
    original:({input,image})=>check(input,image),
    quick:({input,image})=>quickCheck(input,image),
    prepared:({validate,image})=>validate(image)
  };
  const samples={original:[],quick:[],prepared:[]};
  let records=0;
  const names=Object.keys(methods);
  function run(name,reps){
    const fn=methods[name],start=performance.now();
    for(let i=0;i<reps;i++)for(const t of group)records+=fn(t).records;
    return (performance.now()-start)*1000/(reps*group.length);
  }
  for(const name of names)run(name,80);
  for(let j=0;j<9;j++){
    for(let k=0;k<3;k++){
      const name=names[(j+k)%3];
      samples[name].push(run(name,160));
    }
  }
  assert(records>0);
  return {node:process.version,platform:process.platform,cpu:require('node:os').cpus()[0].model,
    tasks:group.map(t=>t.id),callsPerBatch:160*group.length,
    medianUs:Object.fromEntries(names.map(n=>[n,median(samples[n])])),batchMeansUs:samples};
}
const report={tests:suite(),benchmark:bench()};
console.log(JSON.stringify(report,null,2));
if(process.argv.includes('--write')){
  const dir=path.join(__dirname,'results');fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'verify.json'),JSON.stringify(report,null,2)+'\n');
}
