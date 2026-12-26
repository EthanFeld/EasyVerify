'use strict';
// Run one autonomous burst from the first instruction through the last HALT
// or timeout. Instructions and monitored pins use execution clock indices.
const {validateImage}=require('./analyze');
const MAX_TICKS=10000000, MAX_EVENTS=100000;
const uint=(n,max)=>Number.isInteger(n) && n>=0 && n<=max;

function lane(words,bytes) {
  return {words,bytes,pc:0,row:0,tx:bytes[0],rx:0,elapsed:0,remaining:0,value:0,oe:0,
    done:false,fault:false,issued:0,cycles:0,results:[],currentPC:0,currentRow:0};
}

function tick(s,pins) {
  if (s.done) return;
  // Preserve the executing instruction and its register values in the trace.
  // The next instruction sees fresh data immediately after a chained HALT.
  if (s.currentRow!==s.row) {
    s.tx=s.bytes[s.row];
    s.rx=0;
  }
  s.currentPC=s.pc;
  s.currentRow=s.row;
  s.cycles++;
  if (!s.elapsed) s.issued++;
  const w=s.words[s.pc];
  const match=(pins>>>(w>>>28&3)&1)===(w>>>27&1);
  switch (w>>>30) {
    case 0: {
      if (!s.elapsed) {
        const mode=w>>>20&3, sample=w>>>16&7;
        s.value=w>>>26&15;
        s.oe=w>>>22&15;
        if (mode===1) s.value=(s.value&14)|(s.tx&1);
        if (mode===2) s.value=(s.value&14)|(s.tx>>>7);
        if (mode===3) {
          s.value&=14;
          s.oe=(s.oe&14)|(1^(s.tx>>>7));
        }
        if (sample) s.rx=((s.rx<<1)|(pins>>(sample-1)&1))&255;
        if (w&0x80000) s.tx=mode>=2 ? (s.tx<<1&255)|(s.tx>>>7) : (s.tx>>>1)|(s.tx<<7&255);
      }
      if (s.elapsed++===(w&511)) {
        s.elapsed=0;
        const extra=w>>>9&15;
        if (extra) {
          s.remaining=s.remaining ? s.remaining-1 : extra;
          if (s.remaining) { s.pc-=w>>>13&7; break; }
        }
        s.pc++;
      }
      break;
    }
    case 1:
      if (match) {
        s.pc++;
        s.elapsed=0;
      } else if (s.elapsed++===(w&65535)) {
        s.done=s.fault=true;
        s.value=s.oe=0;
      }
      break;
    case 2:
      s.pc=match ? w&63 : s.pc+1;
      break;
    case 3:
      s.results.push(s.rx);
      if (s.row+1===s.bytes.length) s.done=true;
      else {
        s.row++;
        s.pc=s.elapsed=s.remaining=0;
      }
      // Both HALT paths retain value and OE, even while a peer is busy.
      break;
  }
}

function snapshot(s) {
  return {pc:s.currentPC,row:s.currentRow,rx:s.rx,tx:s.tx,done:s.done,fault:s.fault};
}
function changed(s,e) {
  return e.pc!==s.currentPC || e.row!==s.currentRow || e.rx!==s.rx ||
    e.tx!==s.tx || e.done!==s.done || e.fault!==s.fault;
}

function simulate({images,tx,inputs=[],links=[],limit=1000000,trace=true}) {
  if (!uint(limit,MAX_TICKS) || !limit) throw Error('simulation limit must be 1..'+MAX_TICKS);
  if (typeof trace!=='boolean') throw Error('trace must be a boolean');
  if (!Array.isArray(images) || images.length<1 || images.length>2 ||
      !Array.isArray(tx) || tx.length!==images.length) throw Error('expected one or two images and matching TX arrays');
  const paired=images.length===2;
  for (const [i,words] of images.entries()) {
    try {
      validateImage(words,{paired,lane:i});
      const bytes=tx[i];
      if (!Array.isArray(bytes) || !bytes.length || bytes.length>64 || tx[0].length!==bytes.length)
        throw Error('expected equal TX lengths of 1..64 bytes');
      for (const b of bytes) if (!uint(b,255)) throw Error('invalid TX byte');
    } catch (e) { throw Error('lane '+(i?'B':'A')+' - '+e.message); }
  }
  if (!Array.isArray(inputs) || !Array.isArray(links)) throw Error('inputs and links must be arrays');
  let previous=-1;
  for (const event of inputs) {
    if (!Array.isArray(event) || event.length!==2 || !uint(event[0],MAX_TICKS-1) ||
        !uint(event[1],15) || event[0]<=previous)
      throw Error('expected [tick,pins] with increasing ticks and 4-bit pin values');
    previous=event[0];
  }
  let destinations=0, span=0;
  for (const link of links) {
    if (!link || !uint(link.from,3) || !uint(link.to,3) || link.from===link.to ||
        !uint(link.delay,MAX_TICKS) || !link.delay ||
        Object.keys(link).some(k=>!['from','to','delay'].includes(k)))
      throw Error('link requires distinct physical pins 0..3 and positive integer delay');
    if (destinations&(1<<link.to)) throw Error('multiple links drive P'+link.to);
    destinations|=1<<link.to;
    span=Math.max(span,link.delay);
  }
  const history=new Uint8Array(Math.min(span,limit));
  const lanes=images.map((words,i)=>lane(words,tx[i]));
  const events=[];
  let cycles=0, pos=0, external=0, traceTruncated=false;
  while (!lanes[0].done || (paired && !lanes[1].done)) {
    if (cycles>=limit) {
      const i=lanes[0].done ? 1 : 0, s=lanes[i];
      throw Error('simulation limit '+limit+' reached on lane '+(i?'B':'A')+' row '+s.row+' pc '+s.pc);
    }
    if (pos<inputs.length && cycles===inputs[pos][0]) external=inputs[pos++][1];
    let pins=external;
    for (const {from,to,delay} of links) {
      if (cycles<delay) continue;
      const prior=history[(cycles-delay)%history.length];
      if (prior&(16<<from)) pins=(pins&~(1<<to))|((prior>>from&1)<<to);
    }
    tick(lanes[0],pins);
    if (paired) tick(lanes[1],pins>>2);
    const value=paired ? (lanes[0].value&3)|((lanes[1].value&3)<<2) : lanes[0].value;
    const oe=paired ? lanes[0].oe|(lanes[1].oe<<2) : lanes[0].oe;
    if (oe&destinations) {
      const bad=links.find(l=>oe&(1<<l.to));
      throw Error('link contention at tick '+cycles+' on P'+bad.to+' (receiver configured as an output)');
    }
    if (span) history[cycles%history.length]=value|(oe<<4);
    if (trace && !traceTruncated) {
      const e=events.at(-1);
      if (!e || e.pins!==pins || e.value!==value || e.oe!==oe ||
          changed(lanes[0],e.lanes[0]) || (paired && changed(lanes[1],e.lanes[1]))) {
        if (events.length===MAX_EVENTS) traceTruncated=true;
        else events.push({tick:cycles,pins,value,oe,lanes:lanes.map(snapshot)});
      }
    }
    cycles++;
  }
  return {cycles,lanes:lanes.map(s=>({rx:s.results,fault:s.fault,cycles:s.cycles,pc:s.pc,
    row:s.row,issued:s.issued})),trace:events,traceTruncated};
}

// Emit only changed signals. Round each absolute edge to picoseconds
// independently so non-integral clock periods do not accumulate drift.
function vcd(result,clockHz) {
  if (!uint(clockHz,0xffffffff) || !clockHz) throw Error('clockHz must be 1..4294967295');
  if (!result.trace?.length || result.traceTruncated) throw Error('VCD requires a complete enabled trace');
  const hz=BigInt(clockHz);
  const time=t=>'#'+((BigInt(t)*1000000000000n+hz/2n)/hz);
  const lines=['$timescale 1ps $end','$scope module EasyVerify $end'];
  const signals=[];
  function signal(name,width,get) {
    const id=String.fromCharCode(65+signals.length);
    lines.push('$var wire '+width+' '+id+' '+name+' $end');
    signals.push({id,width,get});
  }
  for (const name of ['pins','value','oe']) signal(name,4,e=>e[name]);
  signal('drive',4,e=>{
    let s='';
    for (let i=3;i>=0;i--) s+=e.oe>>i&1 ? e.value>>i&1 : 'z';
    return s;
  });
  result.lanes.forEach((_,i)=>{
    lines.push('$scope module '+(i?'B':'A')+' $end');
    for (const [name,width] of Object.entries({pc:6,row:6,tx:8,rx:8,done:1,fault:1}))
      signal(name,width,e=>+e.lanes[i][name]);
    lines.push('$upscope $end');
  });
  lines.push('$upscope $end','$enddefinitions $end');
  for (const e of result.trace) {
    lines.push(time(e.tick));
    for (const sig of signals) {
      const v=sig.get(e);
      if (v===sig.last) continue;
      sig.last=v;
      lines.push(sig.width===1 ? v+sig.id : 'b'+v.toString(2).padStart(sig.width,'0')+' '+sig.id);
    }
  }
  lines.push(time(result.cycles),'');
  return lines.join('\n');
}
module.exports={simulate,vcd};
