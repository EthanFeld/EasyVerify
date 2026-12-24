'use strict';
// Public patterns are deliberately not repeated as hidden cases. The independent
// wire oracle consumes read(t) only. Reference instructions are used to steer
// *stimuli* at known WAITs and branches, never to compute expected outputs.
const {assemble}=require('../../lib/isa');
const {publicCases}=require('../common');
function pattern(seed){
  let x=seed>>>0;
  const data=new Uint8Array(4096);
  for(let i=0;i<data.length;i++){x^=x<<13;x^=x>>>17;x^=x<<5;data[i]=x>>>28;}
  return t=>data[t%data.length];
}
function vectors(task){
  const source=assemble(task.source);
  const result=[];
  const add=(label,tx,read)=>{
    const expected=task.trace(tx,read);
    if(publicCases.some(c=>c.tx===tx&&expected.pins.every((v,t)=>v===c.read(t))))throw Error('public overlap');
    result.push({label,tx,read,expected});
  };
  for(let tx=0;tx<256;tx++)add('stream-'+tx,tx,pattern(0xf51d09^Math.imul(tx+1,0x6d2b79f5)));
  for(let pins=0;pins<16;pins++)add('constant-'+pins,0x93,()=>pins);
  for(let phase=0;phase<2;phase++)add('alternating-'+phase,0xd2,t=>(t+phase)%2?15:0);
  function route(taken,late,timeout){
    let tick=0,seen=0;
    const base=pattern(0xf3755c), overrides=new Map();
    function set(pin,level){
      overrides.set(tick,(base(tick)&~(1<<pin))|(level<<pin));tick++;
    }
    for(let i=0;i<source.length;i++){
      const w=source[i],op=w>>>30,pin=w>>>28&3,level=w>>>27&1;
      if(op===3)break;
      if(op===0)tick+=(w&511)+1;
      if(op===2){set(pin,taken?level:1-level);if(taken)i=(w&63)-1;}
      if(op===1){
        seen++;
        if(late)for(let j=0;j<(w&65535);j++)set(pin,1-level);
        if(seen===timeout){set(pin,1-level);break;}
        set(pin,level);
      }
    }
    const label='path-'+Number(taken)+(late?'-deadline':'-early')+(timeout?'-timeout-'+timeout:'');
    add(label,taken?0x6d:0xb4,t=>overrides.get(t)??base(t));
    return seen;
  }
  if(source.some(w=>[1,2].includes(w>>>30))){
    for(const take of source.some(w=>w>>>30===2)?[false,true]:[false]){
      route(take,false,0);
      const count=route(take,true,0);
      for(let i=1;i<=count;i++)route(take,true,i);
    }
  }
  return result;
}
module.exports=vectors;
