'use strict';
// Wire specifications. Data is indexed in the original byte, never in a
// simulated shift register. Positions at stalls and exits are part of the
// contract. Intermediate positions constrain just the example witness.
const bytes = (n, f) => Array.from({length:n}, (_,i)=>f(i)).flat();
const mod = n => n & 7;
const c = (ticks, v, e, sample) => ({ticks,v,e,sample});
const d = (ticks,v,e,bit,sample) => ({ticks,v,e,bit:mod(bit),sample});
const z = (ticks,v,e,bit,sample) => ({...d(ticks,v,e,bit,sample),drain:true});
const w = (pin,level,limit,q) => ({kind:'stall',pin,level,limit,q:mod(q)});
const p = q => ({kind:'position',q:mod(q)});
const end = q => ({kind:'end',q:mod(q)});
const fork = (pin,level,q) => ({kind:'test',pin,level,q:mod(q)});
const alt = q => ({kind:'alternative',q:mod(q)});

// Pin oracle. No parsing, machine words, loop counters or assembler calls.
function observe(plan, tx, read) {
  const pins=[], value=[], oe=[], rx=[];
  let latch=0, mask=0, result=0;
  function clock(input, sample) {
    if(sample!==undefined) result=(2*result+((input>>sample)&1))%256;
    pins.push(input); value.push(latch); oe.push(mask); rx.push(result);
  }
  function finish(q,fault) {
    const txFinal = ((tx*257)>>q)&255;
    return {pins,value,oe,rx,txFinal,fault,cycles:pins.length};
  }
  for(let i=0;i<plan.length;i++) {
    const a=plan[i];
    if(a.kind==='end') {
      clock(read(pins.length));
      return finish(a.q,false);
    }
    if(a.kind==='test') {
      const input=read(pins.length);
      clock(input);
      if(((input>>a.pin)&1)===a.level) i=plan.findIndex(b=>b.kind==='alternative');
    } else if(a.kind==='stall') {
      for(let j=1;j<=a.limit;j++){
        const input=read(pins.length);
        if(((input>>a.pin)&1)===a.level) { clock(input); break; }
        if(j===a.limit) {
          latch=mask=0;
          clock(input);
          return finish(a.q,true);
        }
        clock(input);
      }
    } else if(!a.kind) {
      latch=a.v; mask=a.e;
      if(a.bit!==undefined) {
        const bit=(tx>>a.bit)&1;
        if(a.drain) mask|=1-bit;
        else latch|=bit;
      }
      for(let k=0;k<a.ticks;k++) clock(read(pins.length), k===0?a.sample:undefined);
    }
  }
  throw Error('wire plan fell through');
}

// Text emitter for the stimuli. Split pulses, choose legal placements of
// shifts between fixed positions, and vary don't-care bits of data words.
// The regular witness instead preserves the specified cell boundaries.
function emit(plan, seed, rate) {
  let state=seed;
  function rand(n) {
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state/4294967296*n);
  }
  function shuffle(list) {
    for(let i=list.length-1;i>0;i--) {
      const j=rand(i+1);
      [list[i],list[j]]=[list[j],list[i]];
    }
  }
  let start=0, holds=[];
  const lines=[];
  function flush(goal) {
    const missed=new Set();
    function solve(i,q) {
      if(i===holds.length) return q===goal?[]:null;
      if(missed.has(i*8+q)) return null;
      const a=holds[i], choices=[];
      if(a.bit===undefined) choices.push(['lit',1]);
      else {
        if(!a.drain && a.bit===q) choices.push(['lsb',1]);
        if(a.bit===mod(q-1)) choices.push([a.drain?'od':'msb',-1]);
      }
      const options=choices.flatMap(([mode,dir])=>[[mode,0],[mode,dir]]);
      if(seed) shuffle(options);
      for(const [mode,move] of options) {
        const next=solve(i+1,mod(q+move));
        if(next) {
          const v=a.v | (seed&&a.bit!==undefined?rand(2):0);
          const e=a.e | (seed&&a.drain?rand(2):0);
          const sample=a.sample===undefined?'-':'p'+a.sample;
          return [['step',a.ticks,v,e,mode,Number(move!==0),sample].join(' '),...next];
        }
      }
      missed.add(i*8+q);
      return null;
    }
    const code=solve(0,start);
    if(!code) throw Error('Unrealizable segment '+JSON.stringify({start,goal,holds}));
    lines.push(...code);
    holds=[];
    start=goal;
  }
  for(const a of plan) {
    if(a.kind==='position' && seed) continue;
    if(a.kind==='alternative') {
      start=a.q;
      lines.push('other:');
      continue;
    }
    if(a.kind) {
      flush(a.q);
      if(a.kind==='stall') lines.push(['wait',a.pin,a.level,a.limit].join(' '));
      if(a.kind==='test') lines.push(['branch',a.pin,a.level,'other'].join(' '));
      if(a.kind==='end') lines.push('halt');
    } else if(seed && a.ticks>1 && rand(100)<rate) {
      const left=1+rand(a.ticks-1);
      holds.push({...a,ticks:left},{...a,ticks:a.ticks-left,sample:undefined});
    } else holds.push(a);
  }
  return lines.join('\n')+'\n';
}
const corpus=[];
function task(name,description,goal,plan,rate=60) {
  const number=corpus.length+1, id='T'+String(number).padStart(2,'0');
  const witness=emit(plan,0,0), source=emit(plan,0x3915+number*101,rate);
  corpus.push({id,name,description,goal,source,witness,trace:(tx,read)=>observe(plan,tx,read)});
}

task('Aster','Burst of strobed data with a mid-cell sample and a quiet recovery phase.',6,[
  c(4,8,11),
  ...bytes(16,i=>[d(3,0,11,i),d(5,2,11,i,2),c(4,0,11),p(i+1)]),
  c(3,8,11),end(0)
]);
task('Kestrel','Descending address scan with a floating data pin, two samples and a driven marker.',7,[
  c(6,4,6),
  ...bytes(12,i=>[z(4,0,6,7-i),z(3,2,6,7-i,3),z(2,0,6,7-i,0),c(3,4,6),p(-1-i)]),
  c(5,0,0),end(-12)
]);
task('Sparrow','Every other transmit line feeds a two-edge latch. Preserve the wraparound and final orientation.',7,[
  c(3,12,13),
  ...bytes(13,i=>[d(4,4,13,2*i),c(5,0,13,1),c(2,8,13),d(3,12,13,2*i+1),p(2*i+2)]),
  c(7,8,13),end(2)
]);
task('Beryl','Two halves of a gated serial transfer use different pin directions and opposite bit orders.',10,[
  c(4,8,11),
  ...bytes(7,i=>[d(6,0,11,i),d(3,2,11,i,2),c(2,0,11),p(i+1)]),
  c(5,4,4),
  ...bytes(8,i=>[z(3,4,12,6-i),z(6,12,12,6-i,1),c(2,4,12),p(6-i)]),
  c(7,0,0),end(-1)
]);
task('Plover','Per-symbol ready handshake with a return sample on each successful grant.',7,[
  c(6,2,7),
  ...bytes(10,i=>[d(4,0,7,i),w(3,1,5,i),d(2,4,7,i,3),c(3,2,7),p(i+1)]),
  c(3,0,0),end(2)
]);
task('Vela','Gated open-drain response with active-low acknowledgments, a second wait and two observations per cell.',9,[
  c(4,8,10),
  ...bytes(9,i=>[z(3,0,10,7-i),w(2,0,4,-i),z(3,2,10,7-i,0),c(2,10,10),w(2,1,6,-1-i),c(4,8,10,2),p(-1-i)]),
  c(4,0,0),end(-1)
]);
task('Lynx','Select a diagnostic trace or a normal reply on the synchronized command bit.',11,[
  c(6,8,11),fork(2,1,0),
  ...bytes(6,i=>[d(3,0,11,i),d(4,2,11,i,2),c(3,0,11),p(i+1)]),
  end(6),alt(0),
  ...bytes(6,i=>[d(2,8,11,7-i),c(3,2,11,2),c(2,8,11),p(-1-i)]),
  c(4,0,0),end(2)
],22);
task('Cobalt','Four strobes precede a path selection. The slow path needs a fresh ready signal each time.',14,[
  ...bytes(4,i=>[d(3,0,7,i),c(4,2,7,3),c(2,0,7),p(i+1)]),
  fork(3,0,4),
  ...bytes(4,i=>[d(2,4,7,4+i),w(3,1,4,4+i),d(3,6,7,4+i,3),c(2,4,7),p(5+i)]),
  end(0),alt(4),
  ...bytes(5,i=>[z(4,0,6,3-i),z(3,2,6,3-i,3),c(2,4,6),p(3-i)]),
  c(6,0,0),end(-1)
],15);
task('Mica','Acknowledge a wake-up request, then interleave a descending sequence with its previous neighbor.',9,[
  c(6,0,0),w(3,1,7,0),
  ...bytes(11,i=>[d(2,0,7,7-i),d(3,2,7,6-i,3),d(4,4,7,7-i),c(3,6,7),c(2,0,7),p(-i-1)]),
  c(5,0,0),end(-3)
]);
task('Reed','Alternating polarity strobes carry different phases of a cyclic byte, with a repeated observation at each polarity.',9,[
  ...bytes(12,i=>[d(2,0,11,2*i),d(3,2,11,2*i,2),d(4,2,11,2*i,2),c(2,0,11),
                   d(3,8,11,2*i+1),d(2,10,11,2*i+1,2),d(3,10,11,2*i+1,2),c(4,8,11),p(2*i+2)]),
  end(0)
]);
task('Quartz','A burst longer than one hardware repeat with a late marker and an asymmetric guard.',10,[
  c(5,8,13),
  ...bytes(23,i=>[d(4,0,13,i),d(5,4,13,i,1),c(2,0,13),p(i+1)]),
  c(4,8,13),d(3,12,13,7,1),end(0)
]);
task('Oriel','Route the reply after a short preamble. One path reverses the last preamble bit and the other path waits for a grant.',15,[
  ...bytes(4,i=>[d(2,0,11,i),c(3,2,11),p(i+1)]),
  w(2,1,6,4),fork(2,1,4),
  ...bytes(4,i=>[d(4,8,11,3-i),d(3,10,11,3-i,2),c(2,8,11),p(3-i)]),
  c(3,0,0),end(0),alt(4),
  ...bytes(5,i=>[d(2,0,11,4+i),w(2,0,5,4+i),d(3,2,11,4+i,2),c(3,0,11),p(5+i)]),
  c(2,8,11),end(1)
],20);
module.exports=corpus;
