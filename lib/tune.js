'use strict';
// Synthesis from a timing contract. This example has a deliberately small,
// finite search domain. Only the host searches. The ASIC runs plain EV code.
const {step,halt}=require('./isa');
const {optimize}=require('./optimizer');
const {check}=require('./check');
const {simulate}=require('./sim');

function validate(c){
  for(const [k,max] of Object.entries({minLow:32,minHigh:32,latestValid:64,guard:32,maxPhase:32,frameGuard:512,clockHz:1e9})){
    if(!Number.isInteger(c[k])||c[k]<(k==='latestValid'?0:1)||c[k]>max)throw Error('invalid contract parameter: '+k);
  }
}
function synth(low,high,offset,pad){
  const a=[step(pad,4,7)];
  for(let bit=0;bit<8;bit++){
    a.push(step(low,0,7,2));
    if(offset)a.push(step(offset,2,7,2));
    a.push(step(high-offset,2,7,2,1,4));
  }
  return [...a,step(pad,0,7),step(pad,4,7),halt];
}

// Independent monitor on the actual candidate's trace. The input is all ones:
// the eight transitions of RX from 00 to FF reveal the eight sample ticks.
// Recover all edge times from output pins, without reading schedule variables.
function measure(image,c){
  const t=simulate(image,0x96,()=>8,150000);
  const edges=[], samples=[], falls=[];
  for(let i=0;i<t.cycles;i++){
    if(t.oe[i]!==7)throw Error('wrong directions');
    const bus=t.value[i], old=i?t.value[i-1]:4;
    if((bus&2)&&!(old&2))edges.push(i);
    if(!(bus&2)&&(old&2))falls.push(i);
    if(t.rx[i]!== (i?t.rx[i-1]:0))samples.push(i);
    const selected=i>=c.frameGuard&&i<t.cycles-1-c.frameGuard;
    if(!!(bus&4)===selected)throw Error('incorrect CS envelope');
  }
  if(t.fault||edges.length!==8||falls.length!==8||samples.length!==8||t.rx.at(-1)!==255)
    throw Error('invalid number of clock edges or samples');
  const slack={low:Infinity,high:Infinity,setup:Infinity,hold:Infinity};
  let period;
  for(let i=0;i<8;i++){
    const start=i?falls[i-1]:c.frameGuard;
    const edge=edges[i], end=falls[i], sample=samples[i];
    if(!(start<edge&&edge<=sample&&sample<end))return null;
    if(i&&period!==end-start)throw Error('uneven clock');
    period=end-start;
    for(let k=start;k<end;k++)if((t.value[k]&1)!==((0x96>>>(7-i))&1))throw Error('MOSI changed');
    slack.low=Math.min(slack.low,edge-start-c.minLow);
    slack.high=Math.min(slack.high,end-edge-c.minHigh);
    slack.setup=Math.min(slack.setup,sample-start-c.latestValid-c.guard);
    slack.hold=Math.min(slack.hold,end-sample-c.guard);
  }
  if(falls.at(-1)!==t.cycles-1-2*c.frameGuard)throw Error('bad frame finish');
  if(Math.min(...Object.values(slack))<0)return null;
  return {period,cycles:t.cycles,slack};
}

function tune(c){
  validate(c);
  let attempted=0, legal=0;
  const bySize=new Map();
  for(let low=1;low<=c.maxPhase;low++)for(let high=1;high<=c.maxPhase;high++){
    for(let offset=0;offset<high;offset++){
      attempted++;
      const source=synth(low,high,offset,c.frameGuard);
      const measured=measure(source,c);
      if(!measured)continue;
      legal++;
      const {words}=optimize(source);
      check(source,words);
      if(!measure(words,c))throw Error('optimization violated a timing window');
      const cand={low,high,offset,...measured,rateHz:c.clockHz/measured.period,size:words.length,words};
      const old=bySize.get(cand.size);
      if(!old||cand.period<old.period||
        (cand.period===old.period&&Math.abs(low-high)<Math.abs(old.low-old.high)))bySize.set(cand.size,cand);
    }
  }
  let period=Infinity;
  const frontier=[...bySize.values()].sort((a,b)=>a.size-b.size).filter(x=>{
    if(period<=x.period)return false;
    period=x.period;
    return true;
  });
  if(!frontier.length)throw Error('no feasible timing in the bounded domain');
  return {attempted,legal,frontier};
}
module.exports={tune,measure};
