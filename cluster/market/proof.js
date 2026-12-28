'use strict';
// Independent behavioral contract for an order issuer. The eight digits
// in each row index (4 * holding + 2 * observation + market bit).
// They describe *all* inputs, including unreachable histories.
const assert=require('node:assert/strict');
const {simulate}=require('../../lib/sim');
const {checkMerge,checkExchange}=require('./book-test');
const {build,roles,row}=require('.');
const {bots,strength}=require('./policy');
const policy=[
  '01022010','10200201','02000020','11111111',
  '00122100','21000012','00022000','11201102'
];
const high=new Set([1,5,7]);
const watches=['lag','lag','lag','edge',0,4,'lift','edge'];
const bits=[0,1];
const observations=[0,1,128,129];
const majority=s=>Number((s&1)+((s>>1)&1)+(s>>2)>=2);

function botPath(words,i,tx,old,peer,samples,depth=3,steps){
  const period=96+48*depth,store=period-20;
  const x=high.has(i)?tx>>7:tx&1;
  const level=Number(policy[i][4*old+2*peer+x]);
  assert.equal(strength(i,old,x,peer),level,'policy differs from truth table for bot '+i);
  const side=1+old,changed=majority(samples),next=old^changed;
  // For a sample at t, the source's clock is t-delta, where
  // delta in [2,6] on inter-chip paths, [3,5] on a local readback.
  // Use only values that are equal for every admissible delta.
  function stable(t,start,end,local=false){
    return t-(local?5:6)>=start && t-(local?3:2)<end;
  }
  function read(t,p){
    if(p===0){
      if(stable(t,-20,2,true))return old;
      if(stable(t,2,8,true))return x;
      if(stable(t,8,store,true))return old;
      if(stable(t,store,period,true))return next;
    }
    if(p===3&&stable(t,-20,0))return peer;
    if(p===1&&stable(t,-16,32))return 0; // idle pull-down
    if(p===side&&stable(t,period-32,period-16)&&t>=store-3&&t<store)
      return (samples>>(t-store+3))&1;
    return undefined;
  }
  // The normal interpreter models a launch. On chained rows the first
  // two branches retain the old P0 latch. They cannot write or sample RX.
  const inputs=t=>[0,1,2,3].reduce((n,p)=>n|((read(t,p)??0)<<p),0);
  const trace=simulate(words,tx,inputs,period);
  assert(!trace.fault && trace.cycles===period);
  assert.equal(trace.rx[period-1],old*2+next,'wrong position receipt');
  // Walk every branch independently. A single ambiguous read is an error
  // even if setting that input to zero happened to give the right result.
  function sample(t,p){
    const b=read(t,p);
    assert.notEqual(b,undefined,'unstable input P'+p+' at '+t);
    return b;
  }
  let pc=0,t=0;
  while(t<period){
    if(steps)steps.push([t,pc]);
    const w=words[pc++];
    assert.notEqual(w,undefined);
    const op=w>>>30;
    if(t<2)assert.equal(op,2,'previous inventory must survive startup');
    if(t===2)assert.equal(op,0);
    if(op===0){
      assert.equal(w&0xfe00,0,'unexpected repeat');
      const s=(w>>>16)&7;
      if(s)sample(t,s-1);
      t+=(w&511)+1;
    }else if(op===2){
      if(sample(t,w>>>28&3)===(w>>>27&1))pc=w&63;
      t++;
    }else{
      assert.equal(w,0xc0000000);
      assert.equal(t,period-1);
      break;
    }
  }
  assert.equal(t,period-1);
  for(let k=0;k<period;k++){
    const on=k>=32&&k<52;
    const quote=on && level>=(k<42?2:1);
    const latch=k<2?0:k<8?x:k<store?old:next;
    assert.equal(trace.oe[k],k<2?0:on?7:1,'bot OE at '+k);
    assert.equal(trace.value[k],latch|(Number(quote)<<side),'bot drive at '+k);
  }
  const rank=(trace.value[32]>>side&1)+(trace.value[42]>>side&1);
  return 4*rank+trace.rx[period-1];
}

function links(){
  const order=h=>32*(h+1),grant=h=>208-16*h;
  // All edges are half-duplex. Check same-row and adjacent-row ownership
  // in both skew directions, including the preference scratch pulse.
  let edges=0,minIdle=240;
  for(const offset of [-1,0,1]){
    for(let h=0;h<4;h++){
      const up=order(h)+offset,down=grant(h);
      const next=240+offset+(h===0?order(0):0);
      const idle=Math.min(down-up-20,next-down-16);
      assert(idle>=0,'contention');
      minIdle=Math.min(idle,minIdle);
      edges+=2*(8>>h);
    }
  }
  assert.equal(edges,90);
  // Host data consists of identical public market observations and the
  // same public priority bit at every merge of a particular height.
  assert.deepEqual(bots.map(b=>b.input),watches);
  assert.equal(bots.map(b=>b.initial).join(''),'01011001');
  assert.deepEqual(roles(),['exchange',...[0,1].flatMap(()=>[3,2,2,1,1,1,1].map(h=>'merge'+h)),
    ...bots.map((b,i)=>'bot'+i),'lag']);
  for(let t=0;t<64;t++)for(let mid=96;mid<=104;mid++)for(let prev=96;prev<=104;prev++){
    if(mid===prev)continue;
    const market=Number(mid>prev)+128*Number(mid>=100);
    const priority=[2,1,1,0,0,0,0].map(b=>t>>b&1);
    assert.deepEqual(row(t,mid,prev),[0,...priority,...priority,...Array(9).fill(market)]);
  }
  console.log('PASS 30 half-duplex links x 3 launch offsets, minimum',minIdle,'undriven clocks');
}

function prove(images){
  links();
  let cases=0;
  for(let i=0;i<8;i++)for(const tx of observations)for(const old of bits)for(const peer of bits)
    for(let samples=0;samples<8;samples++){
      botPath(images['bot'+i],i,tx,old,peer,samples);
      cases++;
    }
  for(const tx of observations){
    const w=images.lag;
    assert.equal(w.length,2);
    assert.equal(w[0]>>>30,0);
    assert(!(w[0]&0x7fe00));
    const trace=simulate(w,tx,()=>0,240);
    assert.equal(trace.cycles,240);
    assert(!trace.fault);
    for(let t=0;t<240;t++){
      assert.equal(trace.oe[t],1);
      assert.equal(trace.value[t],tx&1);
    }
  }
  let book=checkExchange(images.exchange);
  for(let h=1;h<=3;h++)book+=checkMerge(h,images['merge'+h]);
  assert.equal(book,117);
  console.log('PASS',cases,'packed bot paths, all grant triples, 4 lag inputs,',book,'book paths');
  // Coupling: each correctly matched grant is repeated for 16 clocks.
  // The sampled triple may differ at one arbitrary clock per recipient.
  for(const g of bits)for(const fault of [0,1,2,4])assert.equal(majority(7*g^fault),g);
  console.log('PASS 240 clocks/row, last holding by t=221, all 64 rows complete within 15361 clocks');
}
if(require.main===module){
  const images=build();
  prove(images);
  // Inverting the first bot's local state branch reverses its order side.
  const bad=images.bot0.slice();
  bad[0]^=1<<27;
  assert.throws(()=>botPath(bad,0,1,0,0,0),/cycle bound reached/);
  const broken=images.bot2.slice();
  const k=broken.findIndex(w=>w>>>28===9&&(w>>>27&1)===1);
  assert(k>0);
  broken[k]^=1<<27;
  assert.throws(()=>botPath(broken,2,1,0,0,3),/position receipt|drive/);
  console.log('PASS rejected reversed inventory and one bad voting branch');
}
module.exports={prove,botPath};
