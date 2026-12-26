#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {assemble,listing,hex}=require('./lib/isa');
const {optimize}=require('./lib/optimizer');
const {check}=require('./lib/check');
const {quickCheck}=require('./lib/quick');
const {reschedule}=require('./lib/reschedule');
const {tune}=require('./lib/tune');
function build(source){
  const input=assemble(source), basic=optimize(input,'peephole'), search=optimize(input);
  check(input,basic.words);
  const proof=check(input,search.words);
  if(search.words.length>64)throw Error('optimized program exceeds 64 words: '+search.words.length);
  return {input,baseline:basic.words,words:search.words,stats:search.stats,proof};
}
function emit(stem,words){
  if(!stem)return;
  fs.mkdirSync(path.dirname(stem),{recursive:true});
  const data=Buffer.alloc(words.length*4);
  words.forEach((word,i)=>data.writeUInt32LE(word,i*4));
  fs.writeFileSync(stem+'.bin',data);
  fs.writeFileSync(stem+'.hex',words.map(hex).join('\n')+'\n');
  fs.writeFileSync(stem+'.lst',listing(words));
}
function compact(source){
  const input=assemble(source);
  const result=reschedule(input);
  if(result.words.length>64)throw Error('compacted program exceeds 64 words: '+result.words.length);
  quickCheck(input,result.words);
  return {input,...result};
}
function cli([op,file,out]){
  if(!file||!['build','compact','tune','check','quick'].includes(op))throw Error(
    'Usage: node ev.js build|compact source.ev [output-stem]\n       node ev.js tune contract.json [output-stem]\n       node ev.js check|quick source.ev optimized.hex');
  const src=fs.readFileSync(file,'utf8');
  if(op==='build'){
    const b=build(src);
    console.log('Words: '+b.input.length+' expanded / '+b.baseline.length+' local / '+b.words.length+' search');
    console.log('Equivalence passed',b.proof,b.stats);
    console.log(listing(b.words));
    emit(out,b.words);
  }else if(op==='compact'){
    const b=compact(src);
    console.log('Words: '+b.input.length+' expanded / '+b.previous+' search / '+b.words.length+' compact');
    console.log('Both equivalence checks passed',b.proof);
    console.log(listing(b.words));
    emit(out,b.words);
  }else if(op==='check'||op==='quick'){
    const image=fs.readFileSync(out,'utf8').trim().split(/\s+/).map(s=>{
      if(!/^[0-9a-f]{8}$/i.test(s))throw Error('expected one 8-digit hex word at a time');
      return parseInt(s,16);
    });
    if(image.length>64)throw Error('image too large');
    console.log('Equivalence passed',(op==='quick'?quickCheck:check)(assemble(src),image));
  }else{
    const x=tune(JSON.parse(src));
    console.log(x.legal+' feasible schedules / '+x.attempted+' tried');
    for(const y of x.frontier){
      console.log(y.size+' words | '+y.cycles+' frame ticks | '+(y.rateHz/1e6).toFixed(3)+' MHz SCLK at assumed clock | sample +'+y.offset);
      console.log(listing(y.words));
      if(out)emit(out+'-'+y.size+'w',y.words);
    }
  }
}
module.exports={build,compact,emit};
if(require.main===module){
  const args=process.argv.slice(2);
  if(['build','compact','tune','check','quick'].includes(args[0])){
    try{cli(args);}catch(e){console.error(e.message);process.exitCode=1;}
  }else require('./sdk/cli').main(args);
}
