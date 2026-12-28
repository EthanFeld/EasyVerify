'use strict';
// Decode a shared-clock session from the public traces only. The flat
// market model supplies a separate oracle for the measured decisions.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {programs,session}=require('.');
const {initialCash,initialMid}=require('../policy');
const {compact}=require('../../../ev');
const B=64,N=192,BOT=127,LAG=191,ROWS=64;
const PERIOD=384,PRICE=256,FILL=352,STORE=364;
const sum=a=>a.reduce((s,x)=>s+x,0);

// Reconstruct the physical seat map without calling the deployer.
// Echo observes Trend at the preceding desk. Fade observes Echo at the
// following desk. A rotated 0x9a inventory mask gives four units per desk.
const seats=Array.from({length:B},(_,i)=>{
  const desk=Math.floor(i/8),j=i%8;
  const watch=[B,B,B,B+1,8*((desk+7)%8),8*((desk+1)%8)+4,B+2,B+1][j];
  return {initial:0x9a>>((j+desk)%8)&1,watch,fair:96+(4+5*desk)%9,
    trend:[0,2,3,4,6].includes(j)};
});
// Breadth-first heap slots and contiguous leaf intervals on each side.
const merges=[];
for(const side of [0,1])for(let h=6;h>=1;h--){
  const width=2**h;
  for(let lo=0;lo<B;lo+=width)merges.push({side,h,lo,hi:lo+width});
}
function hex(dir,name){
  return fs.readFileSync(path.join(dir,name+'.hex'),'utf8').trimEnd().split(/\r?\n/).map(s=>{
    assert(/^[0-9a-f]{1,8}$/i.test(s),'invalid hex in '+name);
    return parseInt(s,16);
  });
}
function verifyInputs(dir,prices){
  const images=programs(6);
  for(const [name,words] of Object.entries(images)){
    const stem=path.join(dir,name),bytes=fs.readFileSync(stem+'.bin');
    assert.deepEqual(compact(fs.readFileSync(stem+'.ev','utf8')).words,words,name+' source');
    assert.deepEqual(hex(dir,name),words,name+' hex');
    assert.equal(bytes.length,4*words.length,name+' image size');
    words.forEach((w,i)=>assert.equal(bytes.readUInt32LE(i*4),w,name+' word '+i));
  }
  const roles=['exchange',...merges.map(m=>'merge'+m.h),...seats.map((_,i)=>'bot'+(i%8)),'lag'];
  const slots=hex(dir,'images');
  assert.equal(slots.length,65*N);
  for(const [n,name] of roles.entries()){
    const w=images[name];
    assert.deepEqual(slots.slice(65*n,65*n+65),[w.length,...w,...Array(64-w.length).fill(0)],
      'loader words at node '+n);
  }
  assert.deepEqual(hex(dir,'initial'),seats.map(s=>s.initial),'initial holdings');
  assert.deepEqual(hex(dir,'watch'),seats.map(s=>s.watch),'signal wiring');
  const rows=hex(dir,'rows');
  assert.equal(rows.length,ROWS*N);
  for(const [t,mid] of prices.entries()){
    const up=Number(mid>(prices[t-1]??initialMid));
    const priority=merges.map(({h})=>Math.floor(t/2**(h-1))%2);
    const tape=seats.map(s=>up+(mid>=s.fair?128:0));
    assert.deepEqual(rows.slice(t*N,t*N+N),[0,...priority,...tape,up],'TX row '+t);
  }
}

// Four million pad bytes would otherwise create millions of short
// strings. Validate the delimiters too, so an extra or missing column
// cannot shift all subsequent measurements silently.
function capture(dir,file,rows){
  const data=fs.readFileSync(path.join(dir,file));
  const decoded=new Uint8Array(rows*N);
  const digit=new Int16Array(256).fill(-1);
  for(const ch of '0123456789abcdefABCDEF')digit[ch.charCodeAt(0)]=parseInt(ch,16);
  let at=0;
  for(let r=0;r<rows;r++)for(let i=0;i<N;i++){
    const hi=digit[data[at++]],lo=digit[data[at++]];
    if(!(hi>=0 && lo>=0))assert.fail(file+' invalid byte row '+r+' node '+i);
    decoded[r*N+i]=(hi<<4)|lo;
    if(i===N-1 && data[at]===13)at++;
    if(data[at++]!==(i===N-1?10:32))assert.fail(file+' bad delimiter row '+r+' node '+i);
  }
  assert.equal(at,data.length,file+' length');
  return decoded;
}

// Predict all pad clocks, including those not sampled by a neighbour.
// Scan the original orders in each subtree independently of its children.
function expected(r,node){
  if(node===0)return k=>k<PRICE?0:k<PRICE+16?
    (0xf0|r.code<<2|(r.code?3:0)):(0xc0|r.code<<2);
  if(node===LAG)return ()=>16+r.up;
  if(node<BOT){
    const {side,h,lo,hi}=merges[node-1];
    let rank=0;
    for(let i=lo;i<hi;i++)if(r.before[i]===side)rank=Math.max(rank,r.orders[i]);
    const up=32*(h+1),down=FILL-16*(h-1),who=side?r.seller:r.buyer;
    const grant=who!==null && who>=lo && who<hi ? (who<(lo+hi)/2?2:4) : 0;
    return k=>{
      if(k<7)return 16+((r.phase>>(h-1))&1);
      if(k>=up && k<up+20)return 16+Number(rank>=(k<up+10?2:1));
      if(k>=down && k<down+16)return 96+grant;
      return 0;
    };
  }
  const i=node-BOT,seat=seats[i],old=r.before[i];
  const bit=seat.trend?r.up:Number(r.mid>=seat.fair);
  return k=>{
    if(k<2)return r.t?16+old:0;
    if(k<8)return 16+bit;
    if(k>=32 && k<52)return 112+old+(r.orders[i]>=(k<42?2:1)?2<<old:0);
    return 16+(k<STORE?old:r.after[i]);
  };
}

function score(dir,prices){
  assert.equal(prices.length,ROWS);
  verifyInputs(dir,prices);
  const pins=capture(dir,'pins.txt',ROWS*PERIOD+1),rx=capture(dir,'rx.txt',ROWS);
  const measured=[],balances=seats.map(()=>initialCash);
  for(const r of session(6,prices).rounds){
    const {t,mid}=r,base=t*PERIOD*N;
    for(let n=0;n<N;n++){
      const predict=expected(r,n);
      for(let k=0;k<PERIOD;k++){
        const got=pins[base+k*N+n],want=predict(k);
        if(got!==want)assert.fail('round '+t+' node '+n+' clock '+k+' got '+got+' expected '+want);
      }
    }
    const at=(n,k)=>pins[base+k*N+n]&15;
    const up=at(LAG,0),phase=t%B,code=at(0,PRICE)>>2,price=code?mid+code-2:null;
    const before=seats.map((_,i)=>at(BOT+i,31));
    assert.deepEqual(before,measured.at(-1)?.after??seats.map(s=>s.initial));
    const signals=seats.map(({watch:w})=>{
      if(!t)return w<B?seats[w].initial:0;
      if(w<B)return at(BOT+w,-4);
      return w===B?at(LAG,-4):at(0,-4)>>(w-B+1)&1;
    });
    const orders=seats.map((_,i)=>{
      const first=at(BOT+i,32)>>1,last=at(BOT+i,42)>>1;
      assert(!first || first===last);
      assert(!last || last===1<<before[i]);
      return Number(!!first)+Number(!!last);
    });
    const best=side=>orders.map((_,i)=>i).filter(i=>orders[i] && before[i]===side)
      .sort((a,b)=>orders[b]-orders[a] || (a^phase)-(b^phase))[0]??null;
    const bid=best(0),ask=best(1);
    const winners=side=>{
      const grants=seats.map((_,i)=>at(side*(B-1)+B/2+(i>>1),FILL+7)>>(1+i%2)&1);
      assert.equal(sum(grants),Number(code!==0),'fill count');
      return code?grants.indexOf(1):null;
    };
    const buyer=winners(0),seller=winners(1);
    const after=seats.map((_,i)=>at(BOT+i,STORE));
    for(let n=0;n<N;n++){
      const i=n-BOT;
      const want=n===0?code:n>=BOT && n<LAG?2*before[i]+after[i]:0;
      assert.equal(rx[t*N+n],want,'RX row '+t+' node '+n);
    }
    for(let i=0;i<B;i++){
      const change=Number(i===buyer)-Number(i===seller);
      assert.equal(after[i]-before[i],change);
      balances[i]-=change*(price??0);
    }
    const cash=balances.slice();
    const pnl=cash.map((v,i)=>v+after[i]*mid-initialCash-seats[i].initial*initialMid);
    assert.equal(sum(after),32);
    assert.equal(sum(cash),B*initialCash);
    assert.equal(sum(pnl),32*(mid-initialMid));
    const observed={t,phase,mid,up,bid,ask,buyer,seller,price,code,orders,signals,before,after,cash,pnl};
    assert.deepEqual(observed,r);
    measured.push(observed);
  }
  assert.deepEqual(pins.slice(-N),pins.slice(-2*N,-N),'final held pads');
  console.log('PASS 192 wrappers, 24,577 pad clocks, 12,288 RX bytes, book paths and settlement');
  return measured;
}
module.exports={score};
