'use strict';
const {step,loop,split}=require('./isa');

// Symbols 0 and 1 are constants, 2..9 are TX bits, 10..17 are inverted TX bits.
// q is the index of the original TX bit now occupying position zero.
function events(seq) {
  let q=0;
  const a=seq.map(w=>{
    if(w>>>30===1)return {wait:w,q};
    if(w&0xfe00)throw Error('optimizer input must be unrolled');
    const m=w>>>20&3, v=w>>>26&15, e=w>>>22&15;
    const event={v:v&14,e:e&14,lo:[v&1,2+q,2+((q+7)&7),0][m],
      en:m===3?10+((q+7)&7):e&1, sample:w>>>16&7, ticks:1+(w&511)};
    if(w&0x80000)q=(q+(m>=2?7:1))&7;
    return event;
  });
  return {a,exit:q};
}
function same(x,y,d) {
  if(x.wait||y.wait)return x.wait===y.wait && ((x.q+d)&7)===y.q;
  return x.e===y.e && x.v===y.v && sym(x.lo,d)===y.lo && sym(x.en,d)===y.en;
}
function sym(x,d){return x<2?x:(x>=10?10:2)+((x-2+d)&7);}
function better(old,words,issues) {
  return !old||words<old.cost||(words===old.cost&&issues<old.issues);
}

// Bounded minimum-word search over the following grammar:
//   merge adjacent source events with equal drives and no internal samples,
//   reschedule TX rotations between wait barriers, and tile with single-level
//   translated repeats of equally partitioned source events.
// We do not invent new time boundaries or cross block ends.
function search(seq,stats) {
  const {a,exit}=events(seq), n=a.length;
  const edges=new Map(), memo=new Map();
  function moves(i,q){
    const key=i*8+q;
    if(edges.has(key))return edges.get(key);
    const out=[], x=a[i];
    if(x.wait){
      if(q===x.q)out.push([i+1,q,x.wait]);
    }
    else{
      let mode=0;
      if(x.en>=10) mode=x.en===10+((q+7)&7)?3:-1;
      else if(x.lo>=2) mode=x.lo===2+q?1:x.lo===2+((q+7)&7)?2:-1;
      if(mode>=0){
        let ticks=0;
        for(let k=i;k<n;k++){
          if(k>i&&(a[k].sample||!same(x,a[k],0)))break;
          ticks+=a[k].ticks;
          if(ticks>512)break;
          const word=step(ticks,x.v|(x.lo<2?x.lo:0),x.e|(x.en<2?x.en:0),mode,0,x.sample);
          out.push([k+1,q,word],[k+1,(q+(mode>=2?7:1))&7,word|0x80000]);
        }
      }
    }
    stats.transitions+=out.length;
    edges.set(key,out);
    return out;
  }
  // Later trips may use different TX bits. Translation by the body's net
  // rotation is what makes the same machine words legal on every trip.
  function match(i,j,d) {
    const key=(i*(n+1)+j)*8+d;
    if(memo.has(key))return memo.get(key);
    let count=1;
    const len=j-i;
    outer: for(;count<16 && i+(count+1)*len<=n;count++){
      for(let k=i;k<j;k++){
        const x=a[k],y=a[k+count*len];
        if(x.ticks!==y.ticks||x.sample!==y.sample||!same(x,y,count*d))break outer;
      }
    }
    memo.set(key,count);
    return count;
  }
  const dp=Array.from({length:n+1},()=>new Array(8));
  dp[0][0]={cost:0,issues:0,words:[]};
  for(let i=0;i<n;i++)for(let q=0;q<8;q++){
    const base=dp[i][q];
    if(!base)continue;
    function append(j,r,words,trips){
      stats.candidates++;
      const cost=base.cost+words.length, issues=base.issues+words.length*trips;
      if(!better(dp[j][r],cost,issues))return;
      const body=words.slice();
      if(trips>1)body[body.length-1]=loop(body.at(-1),body.length,trips);
      dp[j][r]={cost,issues,prev:base,words:body};
    }
    // Breadth first search in a local graph without nested hardware repeats.
    // The shortest body reaching (end, rotation) dominates all longer bodies.
    const queue=[[i,q,[]]], seen=new Set();
    for(let h=0;h<queue.length;h++){
      const [pos,state,path]=queue[h];
      for(const [j,r,word] of moves(pos,state)){
        const id=8*j+r;
        if(seen.has(id))continue;
        seen.add(id);
        const body=path.concat(word), len=j-i, d=(r-q)&7;
        if(!path.length)append(j,r,body,1);
        if(word>>>30===0 && j+len<=n){
          const count=match(i,j,d);
          for(let t=2;t<=count;t++)append(i+t*len,(q+t*d)&7,body,t);
        }
        if(body.length<8 && j+len<=n)queue.push([j,r,body]);
      }
    }
  }
  let tail=dp[n][exit];
  if(!tail)throw Error('no legal schedule');
  const blocks=[];
  for(;tail.prev;tail=tail.prev)blocks.push(tail.words);
  return blocks.reverse().flat();
}

// A practical baseline: greedily fuse compatible holds and find the shortest
// packing of byte-identical repeating instructions. Never moves a rotation.
function peephole(seq){
  const merged=[];
  for(const w of seq){
    const u=merged.at(-1);
    if(merged.length&&w>>>30===0&&u>>>30===0&&!(u&0x80000)&&!(w&0x70000)&&
       (w>>>20)===(u>>>20)&&(u&511)+(w&511)+2<=512){
      merged[merged.length-1]=u+(w&511)+1+(w&0x80000);
    }else merged.push(w);
  }
  const best=[[]];
  for(let i=0;i<merged.length;i++){
    function record(end,body){
      if(!best[end]||best[end].length>best[i].length+body.length)best[end]=best[i].concat(body);
    }
    record(i+1,[merged[i]]);
    for(let len=1;len<=8&&i+2*len<=merged.length;len++){
      const body=merged.slice(i,i+len);
      if(body.at(-1)>>>30!==0)continue;
      for(let count=2;count<=16&&i+len*count<=merged.length;count++){
        const k=i+(count-1)*len;
        if(!body.every((w,p)=>w===merged[k+p]))break;
        record(k+len,body.slice(0,-1).concat(loop(body.at(-1),len,count)));
      }
    }
  }
  return best.at(-1);
}
function optimize(words,strategy='search'){
  if(!['search','peephole'].includes(strategy))throw Error('unknown optimizer');
  const stats={transitions:0,candidates:0};
  const blocks=split(words);
  let offset=0;
  for(const b of blocks){
    b.pos=offset;
    if(b.seq.some(w=>w>>>30===0&&(w&0xfe00)))throw Error('optimizer input must be unrolled');
    const local=peephole(b.seq);
    const sem=strategy==='peephole'||local.length<2?local:search(b.seq,stats);
    if(strategy==='search'&&sem.length>local.length)stats.localFallback=(stats.localFallback||0)+1;
    b.body=strategy==='peephole'||sem.length>local.length?local:sem;
    offset+=b.body.length+(b.term!==null?1:0);
  }
  const out=[];
  for(const b of blocks){
    out.push(...b.body);
    if(b.term!==null){
      if(b.target===null)out.push(b.term);
      else out.push(((b.term&~63)|blocks[b.target].pos)>>>0);
    }
  }
  return {words:out,stats};
}
module.exports={optimize};
