'use strict';
// Additional optimization strategy. Keep the original optimizer unmodified so
// that all timing and quality baselines can be rerun on the exact same engine.
const {step,split}=require('./isa');
const {optimize}=require('./optimizer');
const {check}=require('./check');

// Map a sequence of issued steps to observable intervals. q is the input bit
// currently at TX[0]. Samples start new intervals even for a constant bus.
// A wait or a block boundary is a hard barrier, including for TX orientation.
function rewriteSegment(seq){
  let q=0;
  const runs=[];
  for(const w of seq){
    const mode=w>>>20&3, ticks=(w&511)+1, sample=w>>>16&7;
    const v=(w>>>26)&(mode?14:15), e=(w>>>22)&(mode===3?14:15);
    const bit=mode===0?-1:mode===1?q:(q+7)&7;
    const od=mode===3, prev=runs.at(-1);
    if(prev&&!sample&&prev.v===v&&prev.e===e&&prev.bit===bit&&prev.od===od){
      prev.ticks+=ticks;
    }else runs.push({ticks,v,e,bit,od,sample});
    if(w&0x80000)q=(q+(mode>=2?7:1))&7;
  }

  // Encode the fewest possible steps per interval. A long hold is split
  // deterministically. Try both rotate choices at *every* step. Keeping one
  // predecessor per reachable orientation suffices for finding a witness.
  let states=new Map([[0,null]]);
  for(const x of runs){
    for(let remaining=x.ticks;remaining>0;remaining-=512){
      const next=new Map();
      for(const [pos,prev] of states){
        let mode;
        if(x.bit<0)mode=0;
        else if(!x.od&&x.bit===pos)mode=1;
        else if(x.bit===((pos+7)&7))mode=x.od?3:2;
        else continue;
        const base=step(Math.min(512,remaining),x.v,x.e,mode,0,remaining===x.ticks?x.sample:0);
        const shifted=(pos+(mode>=2?7:1))&7;
        if(!next.has(pos))next.set(pos,{prev,word:base});
        if(!next.has(shifted))next.set(shifted,{prev,word:base|0x80000});
      }
      if(next.size===0)return seq;
      states=next;
    }
  }
  // Some source splits were essential to perform enough rotates.
  if(!states.has(q))return seq;
  const out=[];
  for(let p=states.get(q);p;p=p.prev)out.push(p.word);
  return out.reverse();
}
function normalize(input){
  const blocks=split(input);
  let length=0;
  for(const block of blocks){
    block.start=length;
    const body=[];
    let segment=[];
    for(const w of block.seq){
      if(w>>>30===1){
        body.push(...rewriteSegment(segment),w);
        segment=[];
      }else{
        if(w&0xfe00)throw Error('reschedule expects unrolled input');
        segment.push(w);
      }
    }
    body.push(...rewriteSegment(segment));
    block.body=body;
    length+=body.length+Number(block.term!==null);
  }
  const words=[];
  for(const b of blocks){
    words.push(...b.body);
    if(b.term!==null)words.push(b.target===null?b.term:((b.term&~63)|blocks[b.target].start)>>>0);
  }
  return words;
}

// Always retain the old answer if removing boundaries lost a better tiling.
// A rejected translation is a compiler failure, never an unchecked fallback.
function reschedule(input){
  const initial=optimize(input,'search');
  const normalized=normalize(input);
  const changed=normalized.length!==input.length||normalized.some((w,i)=>w!==input[i]);
  const revised=changed?optimize(normalized,'search'):initial;
  const selected=revised.words.length<initial.words.length?revised:initial;
  const proof=check(input,selected.words);
  return {words:selected.words,proof,normalized:normalized.length,
    previous:initial.words.length,usedNormalized:selected!==initial};
}
module.exports={normalize,reschedule};
