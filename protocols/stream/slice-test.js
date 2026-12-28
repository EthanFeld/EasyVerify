'use strict';
// Derive the state graph from the packed program itself. Neither source
// labels nor the generator's choice of CRC taps enter the comparison.
const assert=require('node:assert/strict');
const {compact}=require('../../ev');
const {simulate}=require('../../lib/sim');
const {plan}=require('./slices');
const WAIT=0x68000fff; // P2 high, 4,096 ticks

// Independently reach every local state from launch using the ordinary
// packed ISA interpreter. Exercise adjacent commands, stuffing gaps and
// a single +12 notch in a long pulse (the bench's corruption control).
function replay(words,next){
  const start=next.length-1;
  const paths=new Map([[start,[]]]);
  for(const [s,path] of paths)for(const [k,d] of next[s].entries())
    if(!paths.has(d))paths.set(d,[...path,k]);
  assert.equal(paths.size,next.length);
  for(const [s,path] of paths)for(const [k,d] of next[s].entries()){
    for(const gap of [36,40,44,80,84,85]){
      const commands=[...path,k];
      const end=1+gap*commands.length;
      const result=simulate(words,0,t=>{
        if(!t)return 0;
        if(t>=end)return 4;
        const i=Math.floor((t-1)/gap),age=(t-1)%gap;
        const input=commands[i],long=input&1,notch=!long&&gap===40;
        const high=age<(notch||long?15:gap===44?6:5)&&!(notch&&age===12);
        // The synchronized neighbor can change after the sampling edge.
        return (high?4:0)|((input&2)^(age>24?2:0));
      },end+26);
      assert(!result.fault && result.cycles===end+26);
      for(let t=end-gap;t<end+24;t++){
        assert.equal(result.oe[t],1);
        if(t<end-gap+24)assert.equal(result.value[t],s&1);
        else if(t>=end-gap+26)assert.equal(result.value[t],d&1);
      }
      assert.equal(result.oe[end+24],0);
    }
  }
}

// Visit one command from a waiting PC with the indicated pad latch.
// Forbid changes before +24. All normal paths must re-enter WAIT by
// +27, so the next pulse may arrive on any tick from +36 through +85.
function transition(words,pc,q,high,carry){
  assert.equal(words[pc],WAIT);
  const stop=high>23;
  let t=1,value=q,oe=1; // synchronized high consumed by WAIT at t=0
  pc++;
  while(t<=27){
    const op=words[pc++];
    assert.notEqual(op,undefined);
    if(op===WAIT){
      assert(!stop && t>=15 && t>=high && oe===1,'rearmed during command');
      return {pc:pc-1,q:value};
    }
    if(op===0xc0000000){
      assert(stop && t===25 && !oe && !value,'wrong STOP');
      return null;
    }
    if(op>>>30===2){
      const pin=(op>>>28)&3;
      // P1's old value is guaranteed at +24. P3 is physically tied low.
      assert(pin===3||(pin===1&&t===24)||(pin===2&&(t===12||t===23)),
        'branch outside the sampling window');
      const level=pin===1?carry:pin===2?Number(t<high):0;
      if(level===((op>>>27)&1))pc=op&63;
      t++;
    }else{
      assert.equal(op&~0x044001ff,0,'expected literal STEP on P0 only');
      value=(op>>>26)&1;
      oe=(op>>>22)&1;
      if(t<24)assert(oe===1 && q===value,'changed Q before +24');
      if(stop&&t===24)assert(!oe);
      else assert.equal(oe,1);
      t+=(op&511)+1;
    }
  }
  throw Error('command did not finish by +27');
}

function table({source,size}){
  const {words}=compact(source);
  assert.equal(words[0],0x04400000,'must drive Q high on entry');
  assert.equal(words[1],WAIT);
  const waiting=words.flatMap((w,i)=>w===WAIT?[i]:[]);
  assert.equal(waiting.length,1<<size);
  // Decode the contents of each waiting state via ordinary shifts with
  // zero feedback and zero carry. Every possible bit pattern must occur.
  const q=pc=>{
    assert([0x00400000,0x04400000].includes(words[pc-1]));
    return (words[pc-1]>>>26)&1;
  };
  const index=new Map();
  for(const start of waiting){
    let pc=start,state=0;
    for(let k=0;k<size;k++){
      state|=q(pc)<<k;
      const next=transition(words,pc,q(pc),5,0);
      assert.equal(q(next.pc),next.q);
      pc=next.pc;
    }
    index.set(start,state);
  }
  assert.equal(index.get(1),(1<<size)-1,'wrong initial remainder');
  assert.equal(new Set(index.values()).size,1<<size,'ambiguous state');
  const next=[];
  for(const [pc,s] of index){
    assert.equal(s&1,q(pc));
    next[s]=[];
    for(const carry of [0,1]){
      for(const high of [5,6,15,28]){
        const x=transition(words,pc,q(pc),high,carry);
        if(high===28)assert.equal(x,null);
        else {
          assert.equal(q(x.pc),x.q);
          assert(index.has(x.pc));
          const key=2*carry+Number(high===15);
          if(high===6)assert.equal(next[s][key],index.get(x.pc));
          next[s][key]=index.get(x.pc);
        }
      }
    }
  }
  // A missing command faults and releases the output. The last possible
  // high still wins over timeout in the actual packed ISA interpreter.
  const absent=simulate(words,0,()=>0,4097);
  assert(absent.fault && absent.cycles===4097 && !absent.oe[4096]);
  const late=simulate(words,0,t=>t>=4096?4:0,4122);
  assert(!late.fault && late.cycles===4122 && !late.oe[4120]);
  replay(words,next);
  return next;
}

function reverse(x,n){
  let v=0;
  for(let i=0;i<n;i++)v=(v<<1)|((x>>>i)&1);
  return v;
}

function verify(width){
  const slices=plan(width).map(s=>({...s,next:table(s)}));
  let bits=0;
  for(const s of slices){assert.equal(s.offset,bits);bits+=s.size;}
  assert.equal(bits,width);
  const mask=(1<<width)-1;
  const step=new Uint16Array(2*(mask+1));
  // Independent MSB-first polynomial division. Check both possible
  // next data bits for *every* complete register state, including states
  // not reachable in the supported packet lengths. Choosing input equal
  // to the old low bit also verifies the feedback-zero CRC drain.
  for(let state=0;state<=mask;state++)for(let data=0;data<=1;data++){
    const f=data^(state&1);
    let shifted=0;
    for(const {offset,size,next} of slices){
      const old=(state>>>offset)&((1<<size)-1);
      const carry=(state>>>(offset+size))&1;
      shifted|=next[old][2*carry+f]<<offset;
    }
    const msb=reverse(state,width);
    const inject=data^(msb>>>(width-1));
    const expected=((msb<<1)&mask)^(inject?(width===5?0x05:0x8005):0);
    assert.equal(reverse(shifted,width),expected,'polynomial mismatch at state '+state);
    if(!f)assert.equal(shifted,state>>>1);
    step[2*state+data]=shifted;
  }
  console.log('PASS CRC'+width,2*(mask+1),'complete state/input transitions,',
    slices.length,'slices including STOP and timeout');
  finish(width,step);
}

// Equal CRC banks start at all ones and apply the same transition to each
// unstuffed field bit. Enumerate the entire equality invariant on entry
// to the trailer, including states unreachable for a particular length.
// The sender now shifts with feedback zero and emits inverted Q0. The
// receiver keeps folding the received bits using its own local Q0.
function finish(width,step){
  const target=width===5?0x06:0xb001;
  const states=1<<width;
  for(let start=0;start<states;start++){
    let tx=start,rx=start;
    for(let k=0;k<width;k++){
      const q=tx&1;
      rx=step[2*rx+(q^1)];
      tx=step[2*tx+q];
    }
    assert.equal(tx,0);
    assert.equal(rx,target,'clean packet did not reach the required residue');
  }
  // A single flipped bit creates a fixed, nonzero state difference.
  // For each possible distance to EOP, check how that difference evolves
  // for every good state and both possible subsequent bits. No assumption
  // about the payload, including the rest of the transmitted CRC.
  const limit=width===5?16:80;
  let diff=step[0]^step[1];
  for(let state=0;state<states;state++)assert.equal(step[2*state]^step[2*state+1],diff);
  for(let remaining=0;remaining<limit;remaining++){
    assert.notEqual(diff,0,'undetected flip '+remaining+' bits before packet end');
    const next=step[0]^step[2*diff];
    for(let i=0;i<step.length;i++)assert.equal(step[i]^step[i^(2*diff)],next);
    diff=next;
  }
  console.log('PASS CRC'+width,states,'suffix states and',limit,'single-bit error distances');
}
if(require.main===module){
  verify(5);
  verify(16);
  const top=plan(5).at(-1);
  assert.throws(()=>table({...top,source:top.source.replace('step 11 1 1','step 10 1 1')}),
    /sampling window/);
  console.log('PASS rejected an early feedback sample');
}
module.exports={verify};
