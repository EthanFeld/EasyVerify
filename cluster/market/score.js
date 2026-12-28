'use strict';
// Derive the public replay from raw pad transitions and committed RX. The
// independently sorted policy is an oracle only. No DUT hierarchy reads.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {bots,initialMid,initialCash,period,encode,scenario}=require('./policy');
const {roles,row}=require('.');
const sum=a=>a.reduce((x,y)=>x+y,0);
function read(dir,file,count,cols){
  const lines=fs.readFileSync(path.join(dir,file),'utf8').trimEnd().split(/\r?\n/);
  assert.equal(lines.length,count,file);
  return lines.map(line=>{
    const cells=line.split(' ');
    assert.equal(cells.length,cols,file);
    return cells.map(s=>{
      assert(/^[0-9a-f]{1,8}$/i.test(s),file+' invalid value');
      return parseInt(s,16);
    });
  });
}
function files(dir){
  return {pins:read(dir,'pins.txt',64*period+1,24),rx:read(dir,'rx.txt',64,24)};
}
function binaries(dir,prices,images){
  const words=read(dir,'images.hex',24*65,1).flat();
  for(const [n,role] of roles().entries()){
    const w=images[role],bytes=fs.readFileSync(path.join(dir,role+'.bin'));
    assert.deepEqual(words.slice(65*n,65*n+65),[w.length,...w,...Array(64-w.length).fill(0)]);
    assert.equal(bytes.length,w.length*4);
    for(let i=0;i<w.length;i++)assert.equal(bytes.readUInt32LE(4*i),w[i]);
  }
  const input=read(dir,'rows.hex',24*64,1).flat();
  assert.deepEqual(input,prices.flatMap((mid,t)=>row(t,mid,prices[t-1]??initialMid)));
}

// Predict every pad for each node, including slots that nobody samples.
// Each subtree checks against a flat scan of the relevant original orders.
function pads(r,n){
  const {code,before,after,orders,phase}=r;
  if(n===0)return t=>t<160?0:t<176?(0xf0|code<<2|(code?3:0)):(0xc0|code<<2);
  if(n===23)return ()=>16+r.up;
  if(n<15){
    const ask=Number(n>7),k=n-7*ask;
    const h=k===1?3:k<4?2:1,span=1<<h;
    const lo=k*span-8,hi=lo+span;
    let best=0;
    for(let j=lo;j<hi;j++)if(before[j]===ask)best=Math.max(best,orders[j]);
    const up=32*(h+1),down=224-16*h,who=ask?r.seller:r.buyer;
    const grant=who!==null&&who>=lo&&who<hi ? (who<lo+span/2?2:4):0;
    return t=>{
      if(t<7)return 16+((phase>>(h-1))&1);
      if(t>=up&&t<up+20)return 16+Number(best>=(t<up+10?2:1));
      if(t>=down&&t<down+16)return 96+grant;
      return 0;
    };
  }
  const i=n-15,old=before[i],side=1<<(1+old),x=bots[i].tape==='up'?r.up:r.high;
  return t=>{
    if(t<2)return r.t?16+old:0;
    if(t<8)return 16+x;
    if(t>=32&&t<52)return 112+old+(orders[i]>=(t<42?2:1)?side:0);
    return 16+(t<220?old:after[i]);
  };
}

function score(dir,prices,profile,images){
  binaries(dir,prices,images);
  const {pins,rx}=files(dir);
  const spec=scenario(prices);
  const delay=i=>profile===0?0:(i+profile)%2;
  const previous=bots.map(b=>b.initial),balance=bots.map(()=>initialCash);
  const measured=[];
  for(const r of spec){
    const {t,mid}=r;
    const at=(n,clock)=>pins[t*period+clock+delay(n)][n]&15;
    for(let n=0;n<24;n++){
      const expected=pads(r,n),start=t*period+delay(n);
      for(let k=0;k<period;k++){
        const got=pins[start+k][n],want=expected(k);
        if(got!==want)assert.fail('round '+t+', node '+n+', clock '+k+' got '+got+', wanted '+want);
      }
    }
    const tx=encode(mid,prices[t-1]??initialMid);
    const code=at(0,160)>>2,price=code?mid+code-2:null;
    assert.equal(rx[t][0],code);
    assert.equal(at(0,160)&3,code?3:0);
    const signals=bots.map(({input})=>{
      if(!t)return typeof input==='number'?bots[input].initial:0;
      if(input==='lag')return at(23,-4);
      if(input==='edge')return at(0,-4)>>2&1;
      if(input==='lift')return at(0,-4)>>3;
      return at(input+15,-4);
    });
    const before=previous.slice();
    const orders=bots.map((_,i)=>{
      const early=at(15+i,32)>>1,late=at(15+i,42)>>1;
      assert(!early||early===late);
      assert(!late||late===1<<before[i]);
      assert.equal(at(i+15,31),before[i]);
      return Number(!!early)+Number(!!late);
    });
    const after=bots.map((_,i)=>at(15+i,220));
    const winner=side=>{
      const grants=bots.map((_,i)=>at(side*7+4+(i>>1),210)>>(1+(i&1))&1);
      assert.equal(sum(grants),Number(!!code));
      return code?grants.indexOf(1):null;
    };
    const buyer=winner(0),seller=winner(1);
    const best=side=>{
      const ranked=orders.map((_,i)=>i).filter(i=>before[i]===side&&orders[i]>0);
      return ranked.sort((a,b)=>orders[b]-orders[a]||(a^(t%8))-(b^(t%8)))[0]??null;
    };
    const bid=best(0),ask=best(1);
    for(let i=0;i<24;i++){
      const j=i-15;
      const want=i===0?code:i>=15&&i<23?2*before[j]+after[j]:0;
      assert.equal(rx[t][i],want,'public RX '+i+' round '+t);
    }
    for(let i=0;i<8;i++){
      const change=Number(i===buyer)-Number(i===seller);
      assert.equal(after[i]-before[i],change);
      balance[i]-=change*(price??0);
      previous[i]=after[i];
    }
    assert.equal(sum(after),4);
    assert.equal(sum(balance),8000);
    const pnl=balance.map((money,i)=>money+after[i]*mid-initialCash-bots[i].initial*initialMid);
    assert.equal(sum(pnl),4*(mid-initialMid));
    const observed={t,phase:t%8,mid,up:tx&1,high:tx>>7,orders,bid,ask,buyer,seller,price,code,
      signals,before,after,cash:balance.slice(),pnl};
    assert.deepEqual(observed,r);
    measured.push(observed);
  }
  return measured;
}

// In the negative control, two missed samples of the same winning grant
// should lose a unit. Require that specific divergence, not just any error.
function checkFault(dir){
  const {pins,rx}=files(dir);
  assert.equal(rx[0][0],2);
  assert.equal(pins[214][5]&2,2); // bid subtree 2..3 still awards bot 2
  assert.equal(pins[215][5]&2,2);
  assert.equal(rx[0][16],2,'seller 1 transferred');
  assert.equal(rx[0][17],0,'buyer 2 missed the grant');
  const shares=rx[0].slice(15,23).map(x=>x&1);
  assert.equal(sum(shares),3);
  assert.deepEqual(pins[220].slice(15,23).map(x=>x&1),shares);
  console.log('PASS counterexample: two lost grant samples on Pivot leave 3 shares instead of 4');
}
function checkMutation(sub,dir){
  const {pins,rx}=files(sub),good=path.join(dir,'regular');
  const original=read(good,'images.hex',65*24,1).flat();
  const altered=read(sub,'images.hex',65*24,1).flat();
  original[1+require('./formal/tables').extract().pc]^=1<<27;
  assert.deepEqual(altered,original,'wrong mutation');
  const baseline=files(good);
  assert.deepEqual(pins.slice(0,160),baseline.pins.slice(0,160));
  assert.equal(pins[160][0],baseline.pins[160][0]^2);
  assert.equal(rx[0][0],2);
  assert.equal(rx[0][16],3,'Value kept its unit');
  assert.equal(rx[0][17],1,'Pivot received a unit');
  const holdings=rx[0].slice(15,23).map(v=>v&1);
  assert.deepEqual(holdings,pins[220].slice(15,23).map(v=>v&1));
  assert.equal(sum(holdings),5);
  const cash=rx[0].slice(15,23).map(v=>initialCash+101*((v>>1)-(v&1)));
  assert.equal(sum(cash),7899);
  console.log('PASS counterexample: same price 101, 5 shares, reconstructed cash 7899');
}
// Report the opening receipt of each participant, including runs that
// intentionally violate a contract. Reconstruct money from each side's
// own receipt. A missing leg must remain visible in the cash total.
function openings(dir){
  return ['regular','notch','lost','corrupt'].map(name=>{
    const {pins,rx}=files(path.join(dir,name));
    const code=rx[0][0],price=require('./policy').tape[0]+code-2,grants=pins[160][0]&3;
    const receipts=rx[0].slice(15,23);
    const units=sum(receipts.map(v=>v&1));
    const cash=sum(receipts.map(v=>initialCash+price*((v>>1)-(v&1))));
    const drops=name==='lost'?[214,215]:name==='notch'?[215]:[];
    // Nominal delay 3. Observe the physical grant, then apply the same
    // per-receiver notch as the bench, before the input synchronizers.
    const buyerSamples=[214,215,216].map(t=>drops.includes(t)?0:pins[t][5]>>1&1).join('');
    assert.equal(code,2);
    assert.equal(grants,name==='corrupt'?1:3);
    assert.equal(receipts[2],Number(sum(Array.from(buyerSamples,Number))>=2));
    assert.equal(receipts[1],3-(grants>>1));
    return {name,code,price,grants,buyerSamples,receipts,units,cash};
  });
}
function checkLate(dir){
  const {pins,rx}=files(dir);
  // Bot 2 starts one cycle late. Its high bid arrives after the first
  // decision, but the "any order" bit arrives in time. Its bid and the
  // passive bid from Trend are now erroneously tied.
  assert.equal(pins[32][17]&2,0);
  assert.equal(pins[33][17]&2,2);
  assert.equal(pins[42][17]&2,2);
  assert.equal(pins[64][5]&1,0);
  assert.equal(pins[74][5]&1,1);
  assert.equal(rx[0][0],1);
  assert.deepEqual(rx[0].slice(15,23),[1,2,0,3,3,0,0,3]);
  console.log('PASS delay counterexample: six clocks on one hop change Pivot at 101 to Trend at 100');
}
module.exports={score,checkFault,checkMutation,checkLate,openings};
