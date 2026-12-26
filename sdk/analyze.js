'use strict';
const {split}=require('../lib/isa');

function validateImage(words,{paired=false,lane=0}={}) {
  if (!Array.isArray(words) || !words.length || words.length>64)
    throw Error('expected 1..64 words');
  if (typeof paired!=='boolean' || !(lane===0 || (paired && lane===1)))
    throw Error('invalid paired mode or lane index');
  for (const [pc,w] of words.entries()) {
    if (!Number.isInteger(w) || w<0 || w>0xffffffff) throw Error('invalid word at PC '+pc);
    const op=w>>>30;
    if (paired && (op===0 ? (w&0x03000000) || (w>>>16&7)>2 :
        (op===1 || op===2) && (w>>>28&3)>1))
      throw Error('paired image requires local P0/P1 at PC '+pc);
  }
  // Validate reserved bits, branches, HALT and loop boundaries even in dead code.
  split(words);
}

// One invocation starting with released pads. Synchronized input bits are
// independent at every tick. No assumptions about the protocol peer.
function analyze(words,{paired=false,lane=0,clockHz=60000000}={}) {
  validateImage(words,{paired,lane});
  if (!Number.isSafeInteger(clockHz) || clockHz<=0) throw Error('invalid clockHz');
  const count=words.length, base=lane*2;
  const edges=words.map((w,i)=>w>>>30===3 ? [] : w>>>30===2 ? [i+1,w&63] : [i+1]);
  function closure(seeds) {
    const seen=new Set(seeds);
    for (const pc of seen) for (const dest of edges[pc]) seen.add(dest);
    return seen;
  }
  const live=closure([0]), all=words.map((_,i)=>i);
  const reachable=all.filter(i=>live.has(i)), unreachable=all.filter(i=>!live.has(i));
  const cyclePcs=reachable.filter(i=>closure(edges[i]).has(i));
  const unbounded=closure(cyclePcs);
  const min=words.map(w=>w>>>30===0 ? (w&511)+1 : 1);
  const max=words.map((w,i)=>w>>>30===1 ? (w&65535)+1 : min[i]);
  const lastTrip=Array(count).fill(0), repeats=[];
  // No branch can enter the middle of a repeat or leave it. Charge the
  // extra trips to its closing STEP. Keep the last arrival at interior
  // WAIT instructions separately for faults on a later trip.
  for (const i of reachable) {
    const w=words[i], extra=w>>>9&15;
    if (w>>>30!==0 || !extra) continue;
    const firstPc=i-(w>>>13&7);
    repeats.push({firstPc,pc:i,trips:extra+1});
    let lo=0, hi=0;
    for (let j=firstPc;j<=i;j++) {lo+=min[j]; hi+=max[j];}
    for (let j=firstPc;j<=i;j++) lastTrip[j]=extra*hi;
    min[i]+=extra*lo;
    max[i]+=extra*hi;
  }

  const masks={read:0,drive:0,openDrain:0,sample:0,wait:0,branch:0,tx:0,
    literal:0,lsb:0,msb:0,held:0};
  const oe=Array(count).fill(null);
  for (const i of reachable) {
    const w=words[i], op=w>>>30, pin=w>>>28&3;
    if (op===0) {
      const mode=w>>>20&3, sample=w>>>16&7;
      // Open-drain replaces OE0, even with a zero literal enable mask.
      oe[i]=(w>>>22&15) | Number(mode===3);
      masks.drive|=oe[i];
      masks.literal|=oe[i] & (mode ? 14 : 15);
      if (mode && (oe[i]&1)) {
        masks.tx|=1;
        masks[['','lsb','msb','openDrain'][mode]]|=1;
      }
      if (sample) masks.sample|=1<<(sample-1);
    } else if (op===1) masks.wait|=1<<pin;
    else if (op===2) masks.branch|=1<<pin;
  }
  masks.read=masks.sample | masks.wait | masks.branch;

  const earliest=Array(count).fill(Infinity), latest=Array(count).fill(-Infinity);
  const entering=Array(count).fill(0);
  earliest[0]=latest[0]=0;
  // Positive edge costs and exclusion of cycle descendants from the
  // longest-path update ensure convergence. Held drivers propagate even
  // across a branch cycle that exits with a different mask on a later lap.
  for (;;) {
    let changed=false;
    for (const i of reachable) {
      if (earliest[i]===Infinity) continue;
      for (const j of edges[i]) {
        const lo=earliest[i]+min[i], hi=latest[i]+max[i];
        const pins=entering[j] | (oe[i] ?? entering[i]);
        if (lo<earliest[j]) {earliest[j]=lo; changed=true;}
        if (!unbounded.has(j) && hi>latest[j]) {latest[j]=hi; changed=true;}
        if (pins!==entering[j]) {entering[j]=pins; changed=true;}
      }
    }
    if (!changed) break;
  }
  for (const i of unbounded) latest[i]=Infinity;
  function range(lo,hi) {
    return {minCycles:lo,maxCycles:hi===Infinity ? null : hi,
      minUs:lo*1e6/clockHz,maxUs:hi===Infinity ? null : hi*1e6/clockHz};
  }
  const halts=reachable.filter(i=>words[i]>>>30===3);
  const waits=reachable.filter(i=>words[i]>>>30===1).map(pc=>{
    const w=words[pc], limitCycles=(w&65535)+1;
    return {pc,pin:base+(w>>>28&3),level:w>>>27&1,limitCycles,
      timeout:range(earliest[pc]+limitCycles,latest[pc]+lastTrip[pc]+limitCycles)};
  });
  const halt=range(Math.min(...halts.map(i=>earliest[i]+1)),
    Math.max(...halts.map(i=>latest[i]+1)));
  const timeout=waits.length ? range(Math.min(...waits.map(w=>w.timeout.minCycles)),
    Math.max(...waits.map(w=>w.timeout.maxCycles ?? Infinity))) : null;
  const heldAt=halts.filter(i=>entering[i]);
  for (const i of heldAt) masks.held|=entering[i];
  const pins={};
  for (const [use,mask] of Object.entries(masks))
    pins[use]=[0,1,2,3].filter(p=>mask>>p&1).map(p=>p+base);

  const warnings=[];
  function warn(code,pcs,message) { if (pcs.length) warnings.push({code,message,pcs}); }
  warn('unreachable',unreachable,'These instructions cannot execute from PC 0.');
  warn('branch-cycle',cyclePcs,'A pin sequence can keep this row running indefinitely. Set a host deadline.');
  warn('wait-timeout',waits.map(w=>w.pc),'A missed WAIT deadline releases the pins and discards the unfinished row.');
  warn('halt-drives',heldAt,'HALT can leave '+pins.held.map(p=>'P'+p).join(', ')+' driven until another start, STEP or abort.');
  return {words:count,freeWords:64-count,paired,lane,clockHz,reachable,unreachable,
    cyclePcs,pins,timing:{bounded:!cyclePcs.length,halt,timeout},waits,repeats,warnings};
}

module.exports={analyze,validateImage};
