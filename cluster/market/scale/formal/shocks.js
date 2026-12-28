'use strict';
// Perturb reference *observations*, not bot decisions. The search visits
// every legal sequence differing in zero, one or two positions, including
// adjacent edits that are legal together but not in isolation.
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {tape,initialCash,initialMid,bots}=require('../../policy');
const {tables}=require('../proof');
const N=64,T=64;
const initial=Uint8Array.from({length:N},(_,i)=>bots[(i+(i>>3))&7].initial);
const pivot=Uint8Array.from({length:8},(_,g)=>96+(4+5*g)%9);
const {bot,clear,lag}=tables(6);

function blank(){
  return {mid:initialMid,up:0,code:0,buyer:-1,seller:-1,price:0,trades:0,
    held:initial.slice(),cash:new Int16Array(N).fill(initialCash)};
}

// Use the packed bot and exchange tables. Scan in ascending XOR rank
// and only replace a winning order if strictly better, the flat ranking
// proved for the routers. Every strategy sees the same opening inventory
// vector. Commit fills only after the last order is evaluated.
function settle(t,mid,before,after){
  const up=Number(mid>before.mid),pos=before.held;
  let bid=0,ask=0,buyer=-1,seller=-1,buyIndex,sellIndex;
  for(let rank=0;rank<N;rank++){
    const i=t^rank,g=i>>3,j=i&7;
    const high=Number(mid>=pivot[g]);
    const signal=j<3?before.up:
      j===4?pos[((g+7)&7)*8]:
      j===5?pos[((g+1)&7)*8+4]:
      j===6?before.code>>1:before.code&1;
    const address=32*j+16*pos[i]+8*signal+4*up+2*high;
    const value=bot[address]>>2;
    after.held[i]=bot[address]&1;
    if(pos[i]){
      if(value>ask){ask=value;seller=i;sellIndex=address;}
    }else if(value>bid){bid=value;buyer=i;buyIndex=address;}
  }
  const code=clear[bid*4+ask]>>2;
  after.mid=mid;after.up=lag[up];after.code=code;
  after.price=code?mid+code-2:0;
  after.buyer=code?buyer:-1;after.seller=code?seller:-1;
  after.cash.set(before.cash);
  after.trades=before.trades+Number(!!code);
  if(code){
    after.held[buyer]=bot[buyIndex+1]&1;
    after.held[seller]=bot[sellIndex+1]&1;
    after.cash[buyer]-=after.price;after.cash[seller]+=after.price;
  }
}
function marked(s,i){
  return s.cash[i]-initialCash+s.held[i]*s.mid-initial[i]*initialMid;
}

function play(prices){
  const result=[blank()];
  for(let t=0;t<T;t++){
    const r=blank();
    settle(t,prices[t],result[t],r);
    result.push(r);
  }
  return result;
}
const changes=prices=>prices.flatMap((to,t)=>to===tape[t]?[]:[{t,from:tape[t],to}]);
function impact(canonical,modified,t){
  const changed=[],differentPair=[],differentPrice=[],tradeSwitch=[];
  for(let j=t+1;j<T;j++){
    const a=canonical[j+1],b=modified[j+1];
    if(Boolean(a.code)!==Boolean(b.code))tradeSwitch.push(j);
    if(a.code && b.code){
      if(a.buyer!==b.buyer || a.seller!==b.seller)differentPair.push(j);
      if(a.price!==b.price)differentPrice.push(j);
    }
    if(a.price!==b.price || a.buyer!==b.buyer || a.seller!==b.seller)changed.push(j);
  }
  return {changed,differentPair,differentPrice,tradeSwitch};
}

// Count tapes independently by propagating multiplicities for each
// (previous reference, edit budget) pair. No order or wallet logic here.
function counts(){
  let ways=Array.from({length:3},()=>new Array(9).fill(0));
  ways[0][initialMid-96]=1;
  for(const price of tape){
    const next=ways.map(()=>new Array(9).fill(0));
    for(let e=0;e<=2;e++)for(let prev=0;prev<9;prev++)for(let x=0;x<9;x++){
      const k=e+Number(x+96!==price);
      if(k<=2 && prev!==x)next[k][x]+=ways[e][prev];
    }
    ways=next;
  }
  return ways.map(a=>a.reduce((x,y)=>x+y,0));
}

function search(){
  assert.equal(tape.length,T);
  const base=play(tape),rows=Array.from({length:T+1},blank),path=tape.slice();
  const byEdits=[0,0,0],singleTick={count:0,withLaterChanges:0,mostChanged:null};
  const result={byEdits,singleTick};
  function record(key,value,max,bot){
    const previous=result[key];
    if(previous && (max?previous.value>=value:previous.value<=value))return;
    const hit={value,tape:path.slice(),edits:changes(path)};
    if(bot!==undefined){
      hit.bot=bot;hit.before=marked(base[T],bot);hit.after=marked(rows[T],bot);
    }
    result[key]=hit;
  }
  function finish(used,first){
    byEdits[used]++;
    const last=rows[T];
    record('minTrades',last.trades,false);
    record('maxTrades',last.trades,true);
    for(let i=0;i<N;i++){
      const pnl=marked(last,i);
      record('worstPnl',pnl,false,i);
      record('bestPnl',pnl,true,i);
      record('maxSwing',Math.abs(pnl-marked(base[T],i)),true,i);
    }
    if(used===1 && Math.abs(path[first]-tape[first])===1){
      const stats=impact(base,rows,first),value=stats.changed.length;
      singleTick.count++;
      singleTick.withLaterChanges+=Number(value>0);
      if(!singleTick.mostChanged || value>singleTick.mostChanged.value){
        singleTick.mostChanged={value,tape:path.slice(),edits:changes(path),...stats};
      }
    }
  }
  function walk(t,used,first){
    if(t===T)return finish(used,first);
    const lo=used===2?tape[t]:96, hi=used===2?tape[t]:104;
    for(let m=lo;m<=hi;m++)if(m!==rows[t].mid){
      path[t]=m;
      settle(t,m,rows[t],rows[t+1]);
      const extra=Number(m!==tape[t]);
      walk(t+1,used+extra,!used&&extra?t:first);
    }
  }
  walk(0,0,-1);
  assert.deepEqual(byEdits,counts());
  return result;
}

function replay(result){
  const {session}=require('..');
  const baseline=session(6,tape).rounds;
  function check(prices){
    const flat=play(prices),rows=session(6,prices).rounds;
    const first=changes(prices)[0]?.t??T;
    assert.equal(rows.length,T);
    for(const [t,r] of rows.entries()){
      if(t<first)assert.deepEqual(r,baseline[t],'future reference influenced an earlier auction');
      const x=flat[t+1];
      assert.equal(r.phase,t);
      assert.equal(r.mid,x.mid);
      assert.equal(r.code,x.code);
      assert.equal(r.price??0,x.price);
      assert.equal(r.buyer??-1,x.buyer);
      assert.equal(r.seller??-1,x.seller);
      assert.deepEqual(Array.from(r.after),Array.from(x.held));
      assert.deepEqual(Array.from(r.cash),Array.from(x.cash));
      assert.deepEqual(Array.from(r.pnl),Array.from(x.held,(_,i)=>marked(x,i)));
    }
  }
  check(tape);
  for(const x of [result.minTrades,result.maxTrades,result.worstPnl,result.bestPnl,result.maxSwing])
    check(x.tape);
  let singles=0;
  for(let t=0;t<T;t++)for(const d of [-1,1]){
    const m=tape[t]+d;
    if(m<96||m>104||m===(t?tape[t-1]:initialMid)||m===tape[t+1])continue;
    const prices=tape.slice();prices[t]=m;
    check(prices);singles++;
  }
  assert.equal(singles,result.singleTick.count);
}
if(require.main===module){
  const args=process.argv.slice(2);
  assert(args.length<=1 && args.every(a=>a==='--check'||a==='--write'));
  const result=search();
  replay(result);
  const file=path.join(__dirname,'shocks.json');
  const json=JSON.stringify(result,null,2).replace(/\[\s+\d+(?:,\s+\d+)*\s+\]/g,m=>m.replace(/\s/g,''))+'\n';
  if(args.includes('--write'))fs.writeFileSync(file,json);
  if(args.includes('--check'))assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),result);
  console.log('PASS 64 bots, legal tapes with 0, 1, 2 edits',result.byEdits.join(', '),
    'trades',result.minTrades.value,'to',result.maxTrades.value,'P&L',result.worstPnl.value,'to',result.bestPnl.value);
  const {count,withLaterChanges,mostChanged}=result.singleTick;
  console.log('PASS',count,'one-tick shocks,',withLaterChanges,'alter subsequent trades, maximum',mostChanged.value,
    'later changes after index',mostChanged.edits[0].t);
}
module.exports={search,replay};
