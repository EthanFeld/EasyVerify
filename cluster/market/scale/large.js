'use strict';
// Individual-node software replay. Each role has an outbound decision
// and a return path through the same checked packed-program table. We
// count the complete transaction once, not the number of table reads.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {tables}=require('./proof');
const {layout,changed,stress}=require('.');
const {schedule}=require('../schedule');
const {bots,strength,tape,initialCash,initialMid}=require('../policy');
const sum=a=>a.reduce((s,x)=>s+x,0);

// Independent book. Encode the actual limit price as the primary sort
// key, then XOR priority. Each side gets a numeric sort of all its quotes.
// This oracle maintains its own positions, cash, prior price code and tape.
function flat(seats){
  const n=seats.length,position=Uint8Array.from(seats,s=>s.initial);
  const cash=new Int32Array(n).fill(initialCash),limits=new Int16Array(n),pnl=new Int32Array(n);
  const bids=new Uint32Array(n),asks=new Uint32Array(n);
  let previous=initialMid,direction=0,last=0;
  return (mid,phase,ranks,signals)=>{
    const up=Number(mid>previous);
    let nb=0,na=0;
    for(let i=0;i<n;i++){
      const {input,j,fair}=seats[i],held=position[i];
      // Independently mark each old holding over the price move. Add
      // execution improvement only for the two filled participants below.
      pnl[i]+=held*(mid-previous);
      const s=input==='lag'?direction:input==='edge'?last&1:input==='lift'?last>>1:position[input];
      const rank=strength(j,held,bots[j].tape==='up'?up:Number(mid>=fair),s);
      if(signals[i]!==s || ranks[i]!==rank)assert.fail('wrong signal or order at bot '+i);
      if(!rank)continue;
      limits[i]=mid+(held?-1:1)*(rank===2?1:-1);
      if(held)asks[na++]=limits[i]*n+(i^phase);
      else bids[nb++]=(256-limits[i])*n+(i^phase);
    }
    const first=(a,count)=>count?(a.subarray(0,count).sort()[0]%n)^phase:null;
    const bid=first(bids,nb),ask=first(asks,na);
    const trade=bid!==null && ask!==null && limits[bid]>=limits[ask];
    const buyer=trade?bid:null,seller=trade?ask:null;
    const price=trade?(limits[bid]+limits[ask])/2:null;
    if(trade){
      assert(buyer!==seller && limits[seller]<=price && price<=limits[buyer]);
      position[buyer]=1; position[seller]=0;
      cash[buyer]-=price; cash[seller]+=price;
      pnl[buyer]+=mid-price; pnl[seller]+=price-mid;
    }
    previous=mid; direction=up; last=trade?price-mid+2:0;
    return {bid,ask,buyer,seller,price,cash,position,pnl};
  };
}

function tree(n){
  return {level:new Uint8Array(2*n),grant:new Uint8Array(2*n),request:new Uint8Array(n)};
}
function quote({level,request},n,phase,route){
  // Every interior node, including idle subtrees, gets its own request.
  for(let first=n>>1,h=1;first;first>>=1,h++){
    const table=route[h],preference=(phase>>(h-1)&1)<<4;
    for(let i=first;i<2*first;i++){
      const l=level[2*i],r=level[2*i+1];
      request[i]=preference+4*l+r;
      const word=table[request[i]];
      if(word!==4*Math.max(l,r))assert.fail('incorrect ungranted merge at '+i);
      level[i]=word>>2;
    }
  }
}
function routeBack({level,grant,request},n,enable,route,winner){
  grant[1]=enable;
  let visited=0;
  for(let first=1,h=Math.log2(n);first<n;first*=2,h--){
    const table=route[h];
    // The flat winner identifies the unique authorized child at this
    // height. Check both outputs of every router against that address.
    const child=winner===null?-1:2*first+(winner>>(h-1));
    for(let i=first;i<2*first;i++){
      const word=table[32*grant[i]+request[i]];
      if((word>>2)!==level[i])assert.fail('parent grant changed a quote at '+i);
      grant[2*i]=word&1;
      grant[2*i+1]=word>>1&1;
      if(grant[2*i]!==Number(child===2*i) || grant[2*i+1]!==Number(child===2*i+1))
        assert.fail('misdirected grant at '+i);
      visited++;
    }
  }
  return visited;
}

function replay(depth,prices=tape){
  const {count:n,period,price:priceTick,fill:fillTick}=schedule(depth);
  const {bot,route,clear,lag}=tables(depth);
  const seats=layout(depth),oracle=flat(seats);
  const stride=depth>6?1+(n>>6):1;
  const rtl=depth===6?Object.values(require('./results.json'))
    .find(rows=>rows.length===prices.length && rows.every((r,i)=>r.mid===prices[i])):null;
  if(depth===6)assert(rtl,'no matching 64-bot RTL tape');
  const bids=tree(n),asks=tree(n);
  const held=Uint8Array.from(seats,s=>s.initial),initial=held.slice();
  const cash=new Int32Array(n).fill(initialCash),pnl=new Int32Array(n);
  const orders=new Uint8Array(n),signals=new Uint8Array(n),keys=new Uint8Array(n);
  const active=new Uint8Array(n),filled=new Uint8Array(n),desks=new Uint8Array(n/8);
  const rounds=[];
  let priorCode=0,priorUp=0,roleRounds=0,trades=0,bidOrders=0,askOrders=0,aggressive=0;
  const stock=sum(initial);
  assert.equal(prices.length,64);
  for(const [t,mid] of prices.entries()){
    const phase=(t*stride)%n,up=Number(mid>(prices[t-1]??initialMid));
    const before=rtl?Array.from(held):null;
    for(let i=0;i<n;i++){
      const {input,j,fair}=seats[i],p=held[i];
      const s=typeof input==='number'?held[input]:
        input==='lag'?priorUp:input==='lift'?priorCode>>1:priorCode&1;
      signals[i]=s;
      keys[i]=32*j+16*p+8*s+4*up+2*Number(mid>=fair);
      const word=bot[keys[i]],rank=word>>2;
      if((word&3)!==3*p || rank>2)assert.fail('invalid unfilled receipt at '+i);
      orders[i]=rank;
      bids.level[n+i]=p?0:rank;
      asks.level[n+i]=p?rank:0;
      if(rank){
        active[i]=1;
        if(p)askOrders++; else bidOrders++;
        if(rank===2)aggressive++;
      }
    }
    const spec=oracle(mid,phase,orders,signals);
    quote(bids,n,phase,route);
    quote(asks,n,phase,route);
    const result=clear[4*bids.level[1]+asks.level[1]],code=result>>2;
    const price=code?mid+code-2:null;
    assert.equal(price,spec.price,'price on round '+t);
    assert.equal(result&3,price===null?0:3,'exchange grants');
    roleRounds+=routeBack(bids,n,result&1,route,spec.buyer);
    roleRounds+=routeBack(asks,n,result>>1&1,route,spec.seller);
    priorCode=code; priorUp=lag[up];
    assert.equal(priorUp,up);
    roleRounds+=2; // exchange and direction memory
    let buyer=null,seller=null;
    for(let i=0;i<n;i++){
      const buy=bids.grant[n+i],sell=asks.grant[n+i],old=held[i];
      if((buy && old) || (sell && !old))assert.fail('ineligible fill at '+i);
      if(buy){assert.equal(buyer,null); buyer=i;}
      if(sell){assert.equal(seller,null); seller=i;}
      const word=bot[keys[i]+buy+sell],next=word&1;
      if((word>>2)!==orders[i] || (word>>1&1)!==old || next-old!==buy-sell)
        assert.fail('incorrect settlement receipt at '+i);
      if(next!==old){filled[i]=1;desks[i>>3]=1;}
      held[i]=next;
      cash[i]+=(old-next)*(price??0);
      pnl[i]=cash[i]+next*mid-initialCash-initial[i]*initialMid;
      if(held[i]!==spec.position[i] || cash[i]!==spec.cash[i] || cash[i]<0 || pnl[i]!==spec.pnl[i])
        assert.fail('incorrect account at '+i);
      roleRounds++;
    }
    assert.equal(buyer,spec.buyer);
    assert.equal(seller,spec.seller);
    assert.equal(sum(held),stock);
    assert.equal(sum(cash),n*initialCash);
    assert.equal(sum(pnl),stock*(mid-initialMid));
    if(price!==null)trades++;
    const row={t,phase,mid,buyer,seller,price};
    if(rtl)assert.deepEqual({...row,up,bid:spec.bid,ask:spec.ask,code,before,
      orders:Array.from(orders),signals:Array.from(signals),after:Array.from(held),
      cash:Array.from(cash),pnl:Array.from(pnl)},rtl[t],'RTL mismatch in round '+t);
    rounds.push(row);
  }
  assert.equal(roleRounds,3*n*prices.length);
  return {depth,bots:n,wrappers:3*n,rows:prices.length,roleRounds,period,priceTick,fillTick,
    positionTick:period-20,stride,trades,orders:bidOrders+askOrders,bidOrders,askOrders,aggressive,
    activeBots:sum(active),traders:sum(filled),desksFilled:sum(desks),units:sum(held),
    totalCash:sum(cash),totalPnl:sum(pnl),minCash:cash.reduce((a,b)=>Math.min(a,b)),
    maxCash:cash.reduce((a,b)=>Math.max(a,b)),minPnl:pnl.reduce((a,b)=>Math.min(a,b)),
    maxPnl:pnl.reduce((a,b)=>Math.max(a,b)),rounds};
}

if(require.main===module){
  const args=process.argv.slice(2);
  assert(args.length<=1 && args.every(s=>s==='--check'||s==='--write'),'expected --check or --write');
  const rtl=replay(6);
  replay(6,changed);
  replay(6,stress);
  console.log('PASS 192-node replay matches all RTL rounds and accounts on three tapes');
  const big=replay(16),report={rtl,big},file=path.join(__dirname,'large.json');
  if(args[0]==='--write')fs.writeFileSync(file,JSON.stringify(report)+'\n');
  else assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),report);
  console.log('PASS',big.bots,'bots,',big.roleRounds,'logical role-rounds,',big.orders,
    'orders,',big.trades,'trades,',big.traders,'distinct counterparties');
}
module.exports={replay};
