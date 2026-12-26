'use strict';
// Functional, full-width replay. Only the per-image traces are shared.
// All nodes have their own inputs and messages, reused between rows.
// The separate proof checks timing and which inputs may be sampled.
const {performance}=require('node:perf_hooks');
const {simulate}=require('../../lib/sim');
const {compile}=require('./program');

// Extract messages from the ordinary cycle interpreter, independently of
// the binary checker. Hold each input at its value for the whole row.
function table(words,h,top,period) {
  const options=h===0 ? 2 : h===1 ? 8 : 4;
  const up=new Uint8Array(options), down=new Uint8Array(2*options);
  const runs=h===top ? 1 : 2;
  for (let input=0;input<options;input++) for (let back=0;back<runs;back++) {
    const pins=(h ? input<<1 : 0)|back;
    const trace=simulate(words,h ? 0 : input,()=>pins,period);
    if (trace.fault || trace.cycles!==period) throw Error('bad trace at height '+h);
    let vote, reply;
    for (let t=0;t<period;t++) {
      const oe=trace.oe[t], value=trace.value[t]&oe;
      if (!oe) continue;
      if (h<top && oe===1 && (vote===undefined || vote===value)) vote=value;
      else if (h && oe===(h===1 ? 14 : 6) && (reply===undefined || reply===value)) reply=value;
      else throw Error('unexpected drive at height '+h);
    }
    if (h<top) {
      if (vote===undefined || (back && vote!==up[input])) throw Error('missing or dependent vote');
      up[input]=vote;
    }
    if (h && reply===undefined) throw Error('missing reply');
    if (!h && trace.rx.at(-1)>1) throw Error('invalid RX byte');
    down[2*input+back]=h ? reply>>1 : trace.rx.at(-1);
  }
  return {up,down,runs:options*runs};
}

// Two shards permit all 64 assignments. Otherwise the first two shards
// encode a group number, the last encodes one of four distinct scenarios.
// In the first pair of each group only one vote in the last shard changes.
const ready=[7,3,5,6], failures=[0,2,4,0];
function votes(row,i,n) {
  if (n===2) return row>>(3*i)&7;
  const group=row>>2, phase=row&3;
  if (i<2) return ready[group>>(2*i)&3];
  if (i===n-1) return phase===0 ? 3 : phase===1 ? 1 : phase===2 ? 7 : failures[group&3];
  if (phase===2 && !group) return 7;
  if (phase===3 && (i&7)===2) return failures[(i>>3)&3];
  const x=Math.imul(i,0x9e3779b1)^Math.imul(group,0x5851f42d);
  return ready[(x^(x>>>16)^(phase>>1))&3];
}

function replay(depth=20) {
  if (!Number.isInteger(depth) || depth<1 || depth>24) throw Error('materialized depth must be 1..24');
  const start=performance.now(), {images,period}=compile(depth);
  const shards=2**depth, replicas=3*shards, nodes=5*shards-1, top=depth+1, rows=64;
  const levels=images.map((words,h)=>{
    const count=h ? shards>>(h-1) : replicas;
    return {lookup:table(words,h,top,period),input:new Uint8Array(count),
      up:new Uint8Array(count),back:new Uint8Array(count)};
  });
  const leaf=levels[0], rx=new Uint8Array(replicas);
  const masks=new Uint8Array(shards), history=new Uint8Array(shards);
  const disjoint=new Uint8Array(8);
  for (let a=1;a<8;a++) for (let b=1;b<8;b++) if (!(a&b)) disjoint[a]|=1<<b;
  const grantsByMask=Array(8).fill(0), votesByMask=Array(8).fill(0);
  let committed=0, historyChecks=0, grants=0, singleVoteAborts=0, previousGrants=0;
  for (let row=0;row<rows;row++) {
    // The independent oracle uses only the original three-bit votes.
    let eligible=true;
    const singleFault=shards>2 && (row&3)===1;
    for (let i=0,j=0;i<shards;i++,j+=3) {
      const m=votes(row,i,shards);
      if (singleFault && (m^masks[i])!==(i===shards-1 ? 2 : 0))
        throw Error('unexpected vote change at row '+row+' shard '+i);
      masks[i]=m;
      votesByMask[m]++;
      if ((m&1)+(m>>1&1)+(m>>2)<2) eligible=false;
      leaf.input[j]=m&1;
      leaf.input[j+1]=m>>1&1;
      leaf.input[j+2]=m>>2;
    }
    for (let j=0;j<replicas;j++) leaf.up[j]=leaf.lookup.up[leaf.input[j]];
    for (let h=1;h<=top;h++) {
      const {input,lookup,up}=levels[h], children=levels[h-1].up, width=h===1 ? 3 : 2;
      for (let i=0,j=0;i<input.length;i++,j+=width) {
        input[i]=children[j]|(children[j+1]<<1)|(width===3 ? children[j+2]<<2 : 0);
        if (h<top) up[i]=lookup.up[input[i]];
      }
    }
    for (let h=top;h>=1;h--) {
      const {input,lookup,back}=levels[h], children=levels[h-1].back, width=h===1 ? 3 : 2;
      for (let i=0,j=0;i<input.length;i++,j+=width) {
        const reply=lookup.down[2*input[i]+back[i]];
        children[j]=reply&1;
        children[j+1]=reply>>1&1;
        if (width===3) children[j+2]=reply>>2;
      }
    }
    for (let j=0;j<replicas;j++) rx[j]=leaf.lookup.down[2*leaf.input[j]+leaf.back[j]];
    let rowGrants=0;
    for (let i=0,j=0;i<shards;i++,j+=3) {
      const actual=rx[j]|(rx[j+1]<<1)|(rx[j+2]<<2);
      const expected=eligible ? (masks[i]===7 ? 3 : masks[i]) : 0;
      if (actual!==expected) throw Error('RX mismatch at row '+row+' shard '+i);
      grantsByMask[actual]++;
      rowGrants+=rx[j]+rx[j+1]+rx[j+2];
      if (actual) {
        // One bit per previously authorized pair, including nonadjacent rows.
        if (history[i]&disjoint[actual]) throw Error('disjoint grants at row '+row+' shard '+i);
        if (history[i]) historyChecks++;
        history[i]|=1<<actual;
      }
    }
    if (singleFault) {
      if (previousGrants!==2*shards || rowGrants!==0) throw Error('single-vote abort failed');
      singleVoteAborts++;
    }
    previousGrants=rowGrants;
    grants+=rowGrants;
    if (eligible) committed++;
  }
  return {depth,shards,replicas,nodes,rows,period,committed,aborted:rows-committed,
    singleVoteAborts,grants,historyChecks,replicaRxChecks:rows*replicas,
    nodeRows:rows*nodes,messageBits:2*rows*(nodes-1),votesByMask,grantsByMask,
    localTraces:levels.reduce((n,l)=>n+l.lookup.runs,0),
    stateBytes:3*nodes+rx.length+masks.length+history.length,
    elapsedMs:+(performance.now()-start).toFixed(3)};
}
module.exports={replay,table};
if (require.main===module) {
  const [d='20',command,...extra]=process.argv.slice(2);
  if (extra.length || (command!==undefined && (d!=='24' || command!=='--check')))
    throw Error('node cluster/quorum/replay.js [1..24] or node cluster/quorum/replay.js 24 --check');
  const result=replay(Number(d));
  if (command==='--check') {
    const {node,platform,arch,elapsedMs,...expected}=require('./large.json');
    const {elapsedMs:measured,...actual}=result;
    require('node:assert/strict').deepEqual(actual,expected);
  }
  console.log(JSON.stringify(result,null,2));
}
