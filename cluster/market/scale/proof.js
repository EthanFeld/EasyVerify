'use strict';
// Extract response tables only after checking every observable output
// clock, pad read and possible incoming message of the packed programs.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {schedule}=require('../schedule');
const {programs}=require('.');
const {botPath}=require('../proof');
const {checkExchange,checkMerge}=require('../book-test');
const {simulate}=require('../../../lib/sim');

function tables(depth){
  const {period,count,fill,price}=schedule(depth),images=programs(depth);
  const route=[null],bot=new Uint8Array(256),clear=new Uint8Array(16),lag=new Uint8Array(2);
  const counts={depth,bots:count,wrappers:3*count,images:Object.keys(images).length,
    maxWords:Math.max(...Object.values(images).map(w=>w.length)),
    period,priceTick:price,grantTick:fill,holdingTick:period-20,
    paths:0,edges:4*count-2,windows:0};
  assert(counts.maxWords<=64);
  for(let h=1;h<=depth;h++){
    route[h]=new Uint8Array(64);
    counts.paths+=checkMerge(h,images['merge'+h],depth,route[h]);
    assert.deepEqual(route[h],route[1],'timing changed the routing logic');
  }
  counts.paths+=checkExchange(images.exchange,depth,clear);
  for(let j=0;j<8;j++)for(let inputs=0;inputs<16;inputs++){
    const held=inputs>>3,peer=inputs>>2&1,up=inputs>>1&1,high=inputs&1;
    const tx=up+128*high;
    for(let grant=0;grant<2;grant++){
      const k=32*j+2*inputs+grant;
      for(const error of [0,1,2,4]){
        const result=botPath(images['bot'+j],j,tx,held,peer,7*grant^error,depth);
        if(!error)bot[k]=result;
        else assert.equal(result,bot[k],'a single bad final sample changed settlement');
        counts.paths++;
      }
    }
  }
  // Only literal timing and LSB drive are legal here. No branch or
  // input sample can introduce a second dependency in a long row.
  const w=images.lag;
  assert.equal(w.at(-1),0xc0000000);
  for(const op of w.slice(0,-1))assert.equal(op&~511,0x00500000);
  for(const up of [0,1]){
    const s=simulate(w,up,()=>0,period);
    assert(!s.fault && s.cycles===period && !s.rx.at(-1));
    assert(s.oe.every(e=>e===1)&&s.value.every(v=>v===up));
    lag[up]=s.value[period-1];
    counts.paths++;
  }
  // Each height represents identical bid and ask links in all subtrees.
  // Check the bus drivers, including the NEXT row's scratch write.
  for(let h=0;h<depth;h++){
    const send=32*(h+1),grant=fill-16*h;
    assert.equal(grant,h===depth-1?price+16:fill-16*(h+1)+16);
    for(const skew of [-1,0,1]){
      assert(send+skew+20<=grant);
      assert(grant+16<=period+skew+(h?0:32));
      counts.windows+=2;
    }
  }
  // Top routers (height D) meet the exchange directly.
  assert.equal(price,32*(depth+1)+32);
  for(const skew of [-1,0,1]){
    assert(price-32+skew+20<=price);
    assert(price+16<=period+skew);
    counts.windows+=2;
  }
  return {route,bot,clear,lag,counts};
}

function prove(){
  const {route,good}=require('../formal/tables').extract();
  const report=[];
  let first;
  for(let depth=3;depth<=16;depth++){
    const result=tables(depth);
    first??=result;
    assert.deepEqual(result.bot,first.bot);
    assert.deepEqual(result.lag,first.lag);
    assert.deepEqual(Array.from(result.clear),good);
    for(let j=1;j<=depth;j++)for(let i=0;i<32;i++){
      assert.equal(result.route[j][i],route[i]&12);
      assert.equal(result.route[j][32+i],route[i]);
    }
    report.push(result.counts);
  }
  return report;
}

if(require.main===module){
  const result=prove(),file=path.join(__dirname,'profiles.json');
  if(process.argv.includes('--write'))fs.writeFileSync(file,JSON.stringify(result,null,2)+'\n');
  else assert.deepEqual(result,JSON.parse(fs.readFileSync(file,'utf8')));
  console.log('PASS',result.length,'books,',result.reduce((s,r)=>s+r.paths,0),
    'packed paths including grant faults and cross-row ownership');
}
module.exports={tables,prove};
