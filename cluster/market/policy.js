'use strict';
// Economic policy independent of opcodes. Each bot can hold one unit.
// Desire to own an asset means buying only when flat. A sale requires
// an existing unit. 0 = stay out, 1 = rest one tick away, 2 = cross.
const bots=[
  {name:'Trend',initial:0,tape:'up',input:'lag',watch:'Last direction',
   strategy:'Follow the latest move. Cross after two moves in the same direction.'},
  {name:'Value',initial:1,tape:'high',input:'lag',watch:'Last direction',
   strategy:'Buy below 100 and sell at or above it. Cross when the prior move points toward fair value.'},
  {name:'Pivot',initial:0,tape:'up',input:'lag',watch:'Last direction',
   strategy:'Take the new direction only when the tape turns.'},
  {name:'Maker',initial:1,tape:'up',input:'edge',watch:'Last off-centre trade',
   strategy:'Always quote the passive side allowed by inventory. Earn one tick against the reference on each fill.'},
  {name:'Echo',initial:1,tape:'up',input:0,watch:'Trend inventory',
   strategy:'Copy Trend’s last holding. Cross only when the tape agrees.'},
  {name:'Fade',initial:0,tape:'high',input:4,watch:'Echo inventory',
   strategy:'Hold the opposite of Echo. Cross only on the favourable side of 100.'},
  {name:'Flow',initial:0,tape:'up',input:'lift',watch:'Last aggressive buy fill',
   strategy:'Buy on an uptick after an aggressive buyer traded. Sell on a downtick without that pressure.'},
  {name:'Anchor',initial:1,tape:'high',input:'edge',watch:'Last off-centre trade',
   strategy:'Rebalance toward fair value only after an off-centre print. Quote passively otherwise.'}
];

function strength(i,held,x,signal){
  switch(i){
    case 0:return held===x ? 0 : signal===x ? 2 : 1;
    case 1:return held!==x ? 0 : signal!==x ? 2 : 1;
    case 2:return x!==signal && held!==x ? 2 : 0;
    case 3:return 1;
    case 4:return held===signal ? 0 : x===signal ? 2 : 1;
    case 5:return held!==signal ? 0 : x===held ? 2 : 1;
    case 6:return held!==x && signal===x ? 2 : 0;
    case 7:return signal ? (held===x ? 2 : 0) : 1;
    default:throw Error('unknown bot');
  }
}

const initialMid=100,initialCash=1000,clock=60000000,period=240;
// An illustrative, exogenous reference feed, with trends, reversals,
// consolidation and jumps. There is no next-price input to any strategy.
const tape=[
  101,102,103,104,103,102,101,100, 99,98,97,96,97,98,99,100,
   99,101, 99,101, 98,102, 97,103, 99,98,99,97,96,98,99,101,
  103,102,104,101,100, 98, 96, 97, 99,101,102,103,102,101,100,99,
   98, 99, 98, 97,100,102,101,100,102,104,103,101,99,97,98,100
];

function signal(i,before,priorUp,priorCode){
  const wire=bots[i].input;
  if(wire==='lag')return priorUp;
  if(wire==='lift')return priorCode>>1;
  if(wire==='edge')return priorCode&1;
  return before[wire];
}
function encode(mid,prev){
  if(!Number.isInteger(mid)||mid<96||mid>104||mid===prev)throw Error('expected a move within 96..104');
  return (mid>=100?128:0)|Number(mid>prev);
}

// Flat specification. Sort actual prices, then ties. Use no tree code,
// opcodes, grant paths or firmware output to derive the expected trade.
function expected(t,mid,prev,before,priorUp,priorCode,cash){
  const tx=encode(mid,prev),up=tx&1,high=tx>>>7,phase=t%8;
  const signals=bots.map((_,i)=>signal(i,before,priorUp,priorCode));
  const orders=bots.map((b,i)=>strength(i,before[i],b.tape==='up'?up:high,signals[i]));
  const limit=orders.map((s,i)=>!s ? null : mid+(1-2*before[i])*(s===2?1:-1));
  const best=side=>orders.map((_,i)=>i).filter(i=>orders[i]&&before[i]===side)
    .sort((a,b)=>(limit[a]-limit[b])*(side?1:-1)||(a^phase)-(b^phase))[0]??null;
  const bid=best(0),ask=best(1);
  const cross=bid!==null && ask!==null && limit[bid]>=limit[ask];
  const price=cross?(limit[bid]+limit[ask])/2:null;
  const buyer=cross?bid:null,seller=cross?ask:null;
  const after=before.map((v,i)=>v^Number(i===buyer||i===seller));
  const balance=cash.map((v,i)=>v+price*(before[i]-after[i]));
  const pnl=balance.map((v,i)=>v+after[i]*mid-initialCash-bots[i].initial*initialMid);
  return {t,phase,mid,up,high,orders,bid,ask,buyer,seller,price,code:cross?price-mid+2:0,
    signals,before,after,cash:balance,pnl};
}
function scenario(prices=tape){
  if(!prices.length||prices.length>64)throw Error('expected 1..64 moves');
  const rounds=[];
  for(const [t,m] of prices.entries()){
    const last=rounds.at(-1);
    rounds.push(expected(t,m,last?.mid??initialMid,last?.after??bots.map(b=>b.initial),
      last?.up??0,last?.code??0,last?.cash??bots.map(()=>initialCash)));
  }
  return rounds;
}
module.exports={bots,strength,initialMid,initialCash,clock,period,tape,signal,encode,scenario};
