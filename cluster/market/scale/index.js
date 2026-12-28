'use strict';
const fs=require('node:fs'),path=require('node:path');
const {compact,emit}=require('../../../ev');
const {schedule}=require('../schedule');
const {bot}=require('..');
const {merge,exchange}=require('../book');
const {bots,strength,tape,initialMid,initialCash,encode}=require('../policy');

function layout(depth){
  const {count}=schedule(depth);
  return Array.from({length:count},(_,i)=>{
    const desk=i>>3,j=i&7;
    const input=j===4?(i-4-8+count)%count:j===5?(i-1+8)%count:bots[j].input;
    return {desk,j,initial:bots[(desk+j)%8].initial,fair:96+(4+5*desk)%9,input};
  });
}
// Flat reference. The rank comparison here does not know about routers.
function session(depth,prices=tape){
  const config=layout(depth),n=config.length;
  if(!prices.length||prices.length>64)throw Error('expected 1..64 prices');
  const rounds=[];
  for(const [t,mid] of prices.entries()){
    const prior=rounds.at(-1),up=encode(mid,prior?.mid??initialMid)&1,phase=t%n;
    const before=prior?.after??config.map(b=>b.initial);
    const last=prior?.code??0;
    const signals=config.map(({input:s})=>s==='lag'?prior?.up??0:s==='lift'?last>>1:s==='edge'?last&1:before[s]);
    const orders=config.map(({j,fair},i)=>strength(j,before[i],bots[j].tape==='up'?up:Number(mid>=fair),signals[i]));
    const best=held=>{
      let winner=null;
      for(let i=0;i<n;i++)if(before[i]===held&&orders[i]&&
        (winner===null||orders[i]>orders[winner]||orders[i]===orders[winner]&&(i^phase)<(winner^phase)))
        winner=i;
      return winner;
    };
    const bid=best(0),ask=best(1);
    const buyLimit=bid===null?-Infinity:mid+(orders[bid]===2?1:-1);
    const sellLimit=ask===null?Infinity:mid+(orders[ask]===2?-1:1);
    const match=buyLimit>=sellLimit,price=match?(buyLimit+sellLimit)/2:null;
    const buyer=match?bid:null,seller=match?ask:null;
    const after=before.map((p,i)=>p^Number(buyer===i||seller===i));
    const cash=after.map((p,i)=>(prior?.cash[i]??initialCash)+(before[i]-p)*(price??0));
    const pnl=after.map((p,i)=>cash[i]+p*mid-initialCash-config[i].initial*initialMid);
    rounds.push({t,phase,mid,up,bid,ask,buyer,seller,price,code:match?price-mid+2:0,orders,signals,before,after,cash,pnl});
  }
  return {rounds};
}
function programs(depth,dir){
  const {period}=schedule(depth);
  const lag=period<=513?'step '+(period-1)+' 0 1 lsb 0\nhalt\n':
    'step 512 0 1 lsb 0\nstep '+(period-513)+' 0 1 lsb 0\nhalt\n';
  const src={exchange:exchange(depth),lag};
  for(let h=1;h<=depth;h++)src['merge'+h]=merge(h,depth);
  for(let i=0;i<8;i++)src['bot'+i]=bot(i,depth);
  const images={};
  if(dir)fs.mkdirSync(dir,{recursive:true});
  for(const [name,source] of Object.entries(src)){
    const words=compact(source).words;
    images[name]=words;
    if(dir){
      const stem=path.join(dir,name);
      fs.writeFileSync(stem+'.ev',source);
      emit(stem,words);
    }
  }
  return images;
}
function deploy(dir,depth,prices=tape){
  if(!Array.isArray(prices)||prices.length!==64)throw Error('bench requires 64 prices');
  for(let t=0;t<64;t++)encode(prices[t],t?prices[t-1]:initialMid);
  const {count:n}=schedule(depth),config=layout(depth);
  const images=programs(depth,dir);
  const tree=Array.from({length:n-1},(_,k)=>depth-Math.floor(Math.log2(k+1)));
  const roles=['exchange',...[...tree,...tree].map(h=>'merge'+h),...config.map(b=>'bot'+b.j),'lag'];
  const write=(name,array)=>fs.writeFileSync(path.join(dir,name+'.hex'),array.map(v=>v.toString(16)).join('\n')+'\n');
  write('images',roles.flatMap(name=>{
    const w=images[name];return [w.length,...w,...Array(64-w.length).fill(0)];
  }));
  write('initial',config.map(b=>b.initial));
  write('watch',config.map(({input:s})=>s==='lag'?n:s==='edge'?n+1:s==='lift'?n+2:s));
  write('rows',prices.flatMap((mid,t)=>{
    const up=encode(mid,prices[t-1]??initialMid)&1;
    const preference=tree.map(h=>(t>>(h-1))&1);
    return [0,...preference,...preference,...config.map(b=>up+128*Number(mid>=b.fair)),up];
  }));
  return images;
}
const changed=tape.slice();
changed[33]=101;
const stress=Array.from({length:64},(_,t)=>[96,100,97][t%3]);
module.exports={layout,session,programs,deploy,changed,stress};
