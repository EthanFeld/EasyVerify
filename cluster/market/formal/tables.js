'use strict';
// Derive the SAT model from the exact packed roles. The book checker first
// proves that the sampled levels determine each output for all legal delays.
// Here we only need one representative of each stable input class.
const assert=require('node:assert/strict');
const {compact}=require('../../../ev');
const {simulate}=require('../../../lib/sim');
const {merge,exchange}=require('../book');
const {checkMerge,checkExchange}=require('../book-test');

function order(n,t) {
  return +(t>=0 && t<20 && n>=(t<10?2:1));
}
function trace(words,tx,pins) {
  const s=simulate(words,tx,pins,240);
  assert(!s.fault && s.cycles===240);
  return s;
}

function routes(words,h) {
  assert.equal(checkMerge(h,words),36);
  const table=new Array(32).fill(0);
  for(let prefer=0;prefer<2;prefer++)for(let a=0;a<3;a++)for(let b=0;b<3;b++){
    const at=32*h, grant=208-16*h;
    let level;
    for(const g of [0,1]){
      const s=trace(words,prefer,t=>{
        const k=t-3;
        const parent=(k>=0&&k<7)?prefer:(k>=grant&&k<grant+16)?g:0;
        return parent+2*order(a,k-at)+4*order(b,k-at);
      });
      const hi=s.value[at+32]&1, lo=s.value[at+42]&1;
      assert(hi<=lo);
      const down=(s.value[grant+16]>>1)&3;
      if(!g){
        assert.equal(down,0);
        level=hi+lo;
      }else{
        assert.equal(hi+lo,level,'grant cannot affect upward order');
        table[16*prefer+4*a+b]=4*level+down;
      }
    }
  }
  return table;
}

function auction(words) {
  const table=new Array(16).fill(0);
  for(let bid=0;bid<3;bid++)for(let ask=0;ask<3;ask++){
    const pins=t=>order(bid,t-131)+2*order(ask,t-131);
    const wire=trace(words,0,pins).value[160];
    const s=trace(words,0,t=>pins(t)+(t>=163?(wire&12):0));
    assert.equal(s.rx[239],wire>>2);
    table[4*bid+ask]=s.value[160];
  }
  return table;
}
function extract(){
  const levels=[1,2,3].map(h=>routes(compact(merge(h)).words,h));
  for(const table of levels)assert.deepEqual(table,levels[0]);
  const words=compact(exchange()).words;
  assert.equal(checkExchange(words),9);
  const good=auction(words);
  // Corrupt only the seller grant at the midpoint. The published price,
  // the buyer's grant and all instruction boundaries remain unchanged.
  const pc=words.findIndex(w=>w>>>30===0 && (w>>>22&255)===0xbf && (w&511)===15);
  assert(pc>=0,'no midpoint grant instruction');
  const bad=words.slice();
  bad[pc]^=1<<27;
  assert.throws(()=>checkExchange(bad),/wrong/);
  const faulty=auction(bad);
  assert.deepEqual(faulty,good.map((v,i)=>i===10?v^2:v));
  return {route:levels[0],good,faulty,pc};
}
function lookup(name,table){
  const bits=Math.log2(table.length);
  return [
    'function automatic [3:0] '+name+'(input ['+(bits-1)+':0] i);',
    '    case(i)',
    ...table.map((v,i)=>'        '+i+': '+name+' = '+v+';'),
    '    endcase',
    'endfunction',''
  ].join('\n');
}
module.exports={extract,lookup};
