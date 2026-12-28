'use strict';
// Exhaust the packed book programs. A pin may have either value outside
// its guaranteed window. The decoder below rejects even one such read.
const assert=require('node:assert/strict');
const {compact}=require('../../ev');
const {simulate}=require('../../lib/sim');
const {merge,exchange}=require('./book');

function pins(period) {
  const value=new Uint8Array(period),known=new Uint8Array(period);
  function driven(pin,from,to,bit,own=false) {
    // Delay 3..5 plus relative launch skew -1..+1. Loopback has no skew.
    const first=from+(own?5:6),last=to+(own?3:2);
    assert(first<last);
    for(let t=first;t<last && t<period;t++) {
      assert.equal(known[t]>>pin&1,0);
      known[t]|=1<<pin;
      value[t]|=bit<<pin;
    }
  }
  function order(pin,t,level) {
    driven(pin,t,t+10,Number(level===2));
    driven(pin,t+10,t+20,Number(level>0));
  }
  return {order,driven,known,value};
}

// Simulate each path with the stock interpreter. Independently walk
// instruction boundaries to account for every possible input dependency.
function run(words,seen,inputs,tx,pads,rx=0) {
  assert.equal(words[0]>>>30,0,'overwrite previous row on the first edge');
  const {value,known}=inputs,period=value.length;
  const trace=simulate(words,tx,t=>value[t],period);
  assert(!trace.fault);
  assert.equal(trace.cycles,period);
  assert.equal(trace.rx[period-1],rx,'wrong committed price');
  for(let t=0;t<period;t++) {
    const [v,oe]=pads(t);
    assert.equal(trace.oe[t],oe,'unexpected pin ownership, clock '+t);
    assert.equal(trace.value[t],v,'wrong book output, clock '+t);
  }
  let t=0,pc=0;
  while(t<period) {
    seen.add(pc);
    const word=words[pc++];
    assert.notEqual(word,undefined);
    const op=word>>>30;
    const read=pin=>{
      assert(known[t]&(1<<pin),'unsettled P'+pin+' read at clock '+t);
      return value[t]>>pin&1;
    };
    if(op===0) {
      assert.equal(word&0xfe00,0,'unexpected repeat');
      const mode=word>>20&3,sample=word>>16&7;
      // Only the preference STEP may depend on any part of the TX byte.
      if(mode || (word&0x80000))
        assert(t===0 && mode===1 && (known[6]&1)!==0,'unexpected TX dependence');
      if(sample)read(sample-1);
      t+=(word&511)+1;
    } else if(op===2) {
      if(read(word>>>28&3)===(word>>>27&1))pc=word&63;
      t++;
    } else {
      assert.equal(word,0xc0000000,'unexpected WAIT');
      assert.equal(t,period-1);
      return trace;
    }
  }
  assert.fail('did not retire on the final clock');
}

function checkMerge(height,words,depth=3,table) {
  const period=96+48*depth;
  const seen=new Set();
  const slot=height*32,announce=slot+32,reply=period-32-height*16;
  let cases=0;
  for(let left=0;left<3;left++)for(let right=0;right<3;right++)
    for(let prefer=0;prefer<2;prefer++)for(let grant=0;grant<2;grant++) {
      const input=pins(period);
      for(let t=0;t<period;t++)input.known[t]|=8; // tied-low P3
      input.driven(0,0,7,prefer,true);
      input.order(1,slot,left);
      input.order(2,slot,right);
      input.driven(0,reply,reply+16,grant);
      const best=Math.max(left,right);
      const winner=left===right?prefer:Number(right>left);
      const trace=run(words,seen,input,prefer,t=>{
        if(t<7)return [prefer,1];
        if(t>=announce && t<announce+20)
          return [Number(best>=(t<announce+10?2:1)),1];
        if(t>=reply+16 && t<reply+32)
          return [best && grant ? 2<<winner : 0,6];
        return [0,0];
      });
      if(table){
        const level=(trace.value[announce]&1)+(trace.value[announce+10]&1);
        table[32*grant+16*prefer+4*left+right]=4*level+((trace.value[reply+16]>>1)&3);
      }
      cases++;
    }
  assert.equal(seen.size,words.length,'uncovered merge instruction');
  return cases;
}

function checkExchange(words,depth=3,table) {
  const period=96+48*depth,clear=64+32*depth;
  const seen=new Set();
  let cases=0;
  for(let bid=0;bid<3;bid++)for(let ask=0;ask<3;ask++) {
    const input=pins(period);
    input.order(0,clear-32,bid);
    input.order(1,clear-32,ask);
    // A missing quote is outside the price ladder. Otherwise clear
    // exactly when prices overlap, at the average of the two limits.
    const buyer=[-1,1,3][bid],seller=[5,3,1][ask];
    const price=buyer>=seller ? (buyer+seller)/2 : 0;
    input.driven(2,clear,period,price&1,true);
    input.driven(3,clear,period,price>>1,true);
    const trace=run(words,seen,input,0,t=>{
      if(t<clear)return [0,0];
      if(t<clear+16)return [(price<<2)|(price?3:0),15];
      return [price<<2,12];
    },price);
    if(table)table[4*bid+ask]=trace.value[clear];
    cases++;
  }
  assert.equal(seen.size,words.length,'uncovered exchange instruction');
  return cases;
}

if(require.main===module) {
  let count=0;
  for(const h of [1,2,3])count+=checkMerge(h,compact(merge(h)).words);
  const market=compact(exchange()).words;
  count+=checkExchange(market);
  assert.equal(count,117);
  console.log('PASS',count,'packed book paths, all 240 clocks, settled reads, grants and price RX');
  const early=compact(merge(1)).words;
  early[2]--; // shortens the wait before checking the preferred bid
  early[5]++; // preserve the total length of the all-absent path
  assert.throws(()=>checkMerge(1,early),/unsettled P1 read at clock 37/);
  const bad=market.slice();
  bad[1]^=1<<27;
  assert.throws(()=>checkExchange(bad),/wrong/);
  console.log('PASS rejected early book sample and inverted exchange decision');
}

module.exports={checkMerge,checkExchange};
