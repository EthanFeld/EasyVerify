'use strict';
const {assemble}=require('../lib/isa');
const {optimize}=require('../lib/optimizer');
const {simulate}=require('../lib/sim');
const {check}=require('../lib/check');
const limitMs=90000, attempts=5;

// One unbiased shuffle, then one coin per adjacent pair to balance arms over time.
// Assignment is inverted for B. Seed fixed before the pilot began.
function design(){
  let s=0x63a4e197;
  function draw(n) {
    s^=s<<13;s^=s>>>17;s^=s<<5;
    return Math.floor((s>>>0)*n/4294967296);
  }
  const ids=Array.from({length:12},(_,i)=>'T'+String(i+1).padStart(2,'0'));
  for(let i=11;i>0;i--){const j=draw(i+1);[ids[i],ids[j]]=[ids[j],ids[i]];}
  let head;
  return ids.map((id,i)=>{
    if(!(i%2))head=draw(2);
    return {id,feedback:(i%2===head?'A':'B')};
  });
}
const publicCases=[
  {tx:0,read:()=>0},{tx:255,read:()=>15},
  {tx:0x55,read:t=>t%2?5:10},{tx:0xaa,read:t=>(3*t+6)%16}
];
function diff(expected,observed){
  for(let t=0;t<Math.min(expected.cycles,observed.cycles);t++){
    for(const k of ['value','oe','rx']){
      if(expected[k][t]!==observed[k][t])
        return k+' at tick '+t+' expected '+expected[k][t]+' got '+observed[k][t];
    }
  }
  for(const k of ['cycles','fault','txFinal']){
    if(expected[k]!==observed[k])return k+' expected '+expected[k]+' got '+observed[k];
  }
  return null;
}
function evaluate(task,source,feedback){
  const input=assemble(task.source);
  const r={};
  try{
    const expanded=assemble(source);
    const {words}=optimize(expanded,'peephole');
    r.words=words;
    r.sizeOK=words.length<=Math.min(task.goal,64);
    r.publicPassed=0;
    for(const {tx,read} of publicCases){
      let error;
      try {error=diff(simulate(input,tx,read),simulate(words,tx,read,25000));}
      catch(e){error=e.message;}
      if(error)r.firstFailure??='TX '+tx+' '+error;
      else r.publicPassed++;
    }
    if(feedback){
      const start=process.hrtime.bigint();
      try {r.proof=check(input,words);}
      catch(e){r.mismatch=e.message;}
      r.symbolicUs=Number(process.hrtime.bigint()-start)/1000;
    }
  }catch(e){r.error=e.message;}
  return r;
}
module.exports={limitMs,attempts,publicCases,diff,design,evaluate};
