'use strict';
// Exact finite-horizon optimization, not sampling. Expand every legal
// next reference price. At a fixed round, future decisions depend only
// on holdings, reference, direction and the last print code. Money and
// fill counts affect no decisions, so retain a separate extremal path
// to each state for each objective. Their witnesses may differ.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {simulate}=require('../../../lib/sim');
const {build}=require('..');
const {initialMid,initialCash,bots,strength,signal,scenario,encode}=require('../policy');
const {extract}=require('./tables');

function policies(){
  const images=build();
  return bots.map((b,i)=>{
    const words=images['bot'+i],table=[];
    for(const held of [0,1])for(const peer of [0,1])for(const up of [0,1])for(const high of [0,1]){
      const x=b.tape==='up'?up:high, side=1<<(1+held);
      for(const fill of [0,1]){
        const next=held^fill;
        const s=simulate(words,up+128*high,t=>{
          const k=t-3;
          const p=k>=220?next:(k>=2 && k<8)?x:held;
          return p+(peer<<3)+(k>=208 && k<224?side*fill:0);
        },240);
        assert(!s.fault && s.cycles===240);
        assert.equal(s.rx[239],2*held+next);
        const order=+(!!(s.value[32]&side)) + +(!!(s.value[42]&side));
        assert.equal(order,strength(i,held,x,peer));
        table[8*held+4*peer+2*up+high]=order;
      }
    }
    return table;
  });
}

function market(){
  const {route,good}=extract(),orders=policies();
  assert.equal(orders.length,8);
  const bid=new Uint8Array(16),ask=new Uint8Array(16);
  function winner(tree){
    let i=1;
    while(i<8)i=2*i+((tree[i]>>1)&1);
    return i-8;
  }
  return (state,mid,phase)=>{
    const tx=encode(mid,state.mid),up=tx&1,high=tx>>7;
    for(let i=0;i<8;i++){
      const held=state.positions[i],peer=signal(i,state.positions,state.up,state.code);
      const level=orders[i][8*held+4*peer+2*up+high];
      bid[i+8]=held?0:level*4;
      ask[i+8]=held?level*4:0;
    }
    for(let j=7;j>=1;j--){
      const tie=((phase>>(j>=4?0:j>=2?1:2))&1)*16;
      bid[j]=route[tie+ (bid[2*j]&12) + (bid[2*j+1]>>2)];
      ask[j]=route[tie+ (ask[2*j]&12) + (ask[2*j+1]>>2)];
    }
    const outcome=good[(bid[1]&12)+(ask[1]>>2)],code=outcome>>2;
    const buy=(outcome&1)?winner(bid):-1,sell=(outcome&2)?winner(ask):-1;
    const mask=code?state.mask^(1<<buy)^(1<<sell):state.mask;
    return {mask,mid,up,code,buy,sell,price:code?mid+code-2:0};
  };
}

// Components 4i..4i+3 are cash, negated cash, fills and negated fills.
// Components 32..33 are trades and negated trades. All fit signed 16
// bits even for 64 consecutive purchases or sales at the widest limit.
function state({mask,mid,up,code}){
  return {mask,mid,up,code,ways:0n,
    positions:Array.from({length:8},(_,i)=>(mask>>i)&1),
    cost:new Int16Array(34).fill(32767),pred:new Int32Array(34)};
}
function relax(dst,src,from,edge){
  dst.ways+=src.ways;
  for(let c=0;c<34;c++){
    const i=c>>2;
    const side=Number(edge.sell===i)-Number(edge.buy===i);
    const inc=i===8?Number(!!edge.code):(c&2)?Math.abs(side):side*edge.price;
    const value=src.cost[c]+((c&1)?-inc:inc);
    if(value<dst.cost[c]){
      dst.cost[c]=value;
      dst.pred[c]=from;
    }
  }
}
function bounds(rounds=64){
  assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=64);
  const start=state({mask:bots.reduce((m,b,i)=>m|(b.initial<<i),0),mid:initialMid,up:0,code:0});
  start.cost.fill(0);
  start.ways=1n;
  bots.forEach((b,i)=>{start.cost[4*i]=initialCash;start.cost[4*i+1]=-initialCash;});
  const step=market(),layers=[[start]];
  let states=1,transitions=0;
  for(let t=0;t<rounds;t++){
    const added=new Map();
    for(const [index,s] of layers[t].entries()){
      for(let m=96;m<=104;m++)if(m!==s.mid){
        const edge=step(s,m,t%8);
        const key=(((m*256+edge.mask)*2+edge.up)*4+edge.code);
        if(!added.has(key))added.set(key,state(edge));
        relax(added.get(key),s,index,edge);
        transitions++;
      }
    }
    const next=Array.from(added.values());
    assert.equal(next.reduce((n,s)=>n+s.ways,0n),8n**BigInt(t+1));
    layers.push(next);
    states+=next.length;
  }
  function best(metric,prefix=false,pnl=false){
    const sign=metric&1?-1:1,i=metric>>2;
    let minimum=Infinity,node,depth;
    for(let t=prefix?0:rounds;t<=rounds;t++)for(const s of layers[t]){
      const adjustment=pnl?s.positions[i]*s.mid-initialCash-bots[i].initial*initialMid:0;
      const cost=s.cost[metric]+sign*adjustment;
      if(cost<minimum){minimum=cost;node=s;depth=t;}
    }
    const tape=[];
    for(let t=depth;t>0;t--){
      tape[t-1]=node.mid;
      node=layers[t-1][node.pred[metric]];
    }
    // A prefix witness can be extended by any legal suffix.
    while(tape.length<rounds)tape.push(tape.at(-1)===96?97:96);
    const value=sign*minimum||0;
    const replay=scenario(tape);
    const result=pnl?replay.at(-1).pnl[i]:
      prefix?Math.min(initialCash,...replay.map(r=>r.cash[i])):
      replay.filter(r=>i===8?!!r.code:r.buyer===i||r.seller===i).length;
    assert.equal(result,value,'flat policy disagrees with optimum for metric '+metric);
    return {value,tape};
  }
  return {rounds,tapes:String(8n**BigInt(rounds)),states,transitions,
    bots:bots.map(({name},i)=>({name,minPnl:best(4*i,false,true),maxPnl:best(4*i+1,false,true),
      minCash:best(4*i,true),minFills:best(4*i+2),maxFills:best(4*i+3)})),
    minTrades:best(32),maxTrades:best(33)};
}

// Cross-check the recurrence against all 4,096 explicit tapes of length
// four, including histories that merge. Use the policy's flat price sort
// and full ledgers here, without calling the tournament or path optimizer.
function checkShort(){
  const answer=bounds(4),seen=new Set();
  function visit(prefix,last){
    if(prefix.length<4){
      for(let m=96;m<=104;m++)if(m!==last)visit([...prefix,m],m);
      return;
    }
    function compare(min,quantity,max){
      assert(min.value<=quantity);
      if(min.value===quantity)seen.add(min);
      if(max){
        assert(quantity<=max.value);
        if(quantity===max.value)seen.add(max);
      }
    }
    const rows=scenario(prefix);
    compare(answer.minTrades,rows.filter(r=>r.code!==0).length,answer.maxTrades);
    answer.bots.forEach((b,i)=>{
      compare(b.minPnl,rows.at(-1).pnl[i],b.maxPnl);
      compare(b.minCash,Math.min(initialCash,...rows.map(r=>r.cash[i])));
      compare(b.minFills,rows.filter(r=>r.before[i]!==r.after[i]).length,b.maxFills);
    });
  }
  visit([],initialMid);
  assert.equal(seen.size,42);
  console.log('PASS all 42 extrema agree with explicit enumeration of 4096 four-round tapes');
}

if(require.main===module){
  const args=process.argv.slice(2);
  assert(args.length<=1 && args.every(s=>s==='--write'||s==='--check'));
  const result=bounds();
  const file=path.join(__dirname,'bounds.json');
  // Keep each 64-price witness compact for review.
  const json=JSON.stringify(result,null,2).replace(/\[\s+\d+(?:,\s+\d+)+\s+\]/g,m=>m.replace(/\s/g,''))+'\n';
  if(args.includes('--write'))fs.writeFileSync(file,json);
  if(args.includes('--check')){
    assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),result);
    checkShort();
  }
  console.log('PASS all',result.tapes,'price tapes,',result.states,'layer states,',result.transitions,'transitions');
  console.log('Trades',result.minTrades.value,'to',result.maxTrades.value);
  for(const b of result.bots)console.log(b.name,'P&L',b.minPnl.value,'to',b.maxPnl.value,
    'cash floor',b.minCash.value,'fills',b.minFills.value,'to',b.maxFills.value);
}
module.exports={bounds};
