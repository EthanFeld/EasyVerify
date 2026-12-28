'use strict';
// Bundle measured auctions and the corresponding *reconstructed* firmware
// paths. Never infer a fill from what the packed program was meant to do.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const {bots,tape}=require('../../cluster/market/policy');
const {layout,programs,changed,stress,session}=require('../../cluster/market/scale');
const {botPath}=require('../../cluster/market/proof');
const {listing}=require('../../lib/isa');
const runs=require('../../cluster/market/scale/results.json');
const profiles=require('../../cluster/market/scale/profiles.json');
const shocks=require('../../cluster/market/scale/formal/shocks.json');
const {big}=require('../../cluster/market/scale/large.json');
const seats=layout(6),images=programs(6);
const assembly=bots.map((_,i)=>listing(images['bot'+i]).trimEnd().split('\n'));
const paths={};
for(const [name,prices] of Object.entries({base:tape,shock:changed,stress})){
  const rows=runs[name];
  assert.deepEqual(rows,session(6,prices).rounds);
  for(const r of rows)for(const [id,{j,fair}] of seats.entries()){
    const tx=r.up+128*Number(r.mid>=fair);
    const hit=Number(id===r.buyer||id===r.seller);
    const args=[j,tx,r.before[id],r.signals[id],7*hit];
    const steps=[];
    const word=botPath(images['bot'+j],...args,6,steps);
    assert.equal(word,4*r.orders[id]+2*r.before[id]+r.after[id]);
    assert.equal(steps.at(-1)[0],383);
    paths[args.join()]=steps;
  }
}
const diffs=runs.base.filter((a,t)=>a.buyer!==runs.shock[t].buyer||a.seller!==runs.shock[t].seller).map(a=>a.t);
const prices=runs.base.filter((a,t)=>a.price!==runs.shock[t].price).map(a=>a.t);
const edit=shocks.singleTick.mostChanged;
assert.deepEqual(changed,edit.tape);
assert.deepEqual(diffs,[33,...edit.differentPair]);
assert.deepEqual(prices,edit.differentPrice);
assert.equal(diffs.length,13);
assert.equal(prices.length,6);
assert.equal(shocks.byEdits.reduce((a,b)=>a+b),77170);
assert.equal(shocks.minTrades.value,64);
assert.equal(runs.stress.filter(r=>r.price===null).length,14);
assert.equal(big.orders,2585836);
assert.equal(big.bots,65536);
assert.equal(big.trades,64);
assert.equal(profiles.length,14);
const data={runs,seats,paths,assembly,profiles,big,diffs,prices,names:bots.map(b=>b.name),
  rules:bots.map(b=>b.strategy),single:shocks.singleTick.count,affected:shocks.singleTick.withLaterChanges,
  worst:shocks.worstPnl.value,best:shocks.bestPnl.value};
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n/g,'\n');
const file='index.html',js=read('viewer.js');
const html=read('template.html').replace('/*CSS*/',()=>read('style.css'))
  .replace('/*DATA*/',()=>JSON.stringify(data).replace(/</g,'\\u003c')).replace('/*JS*/',()=>js);
// Exercise the shipped renderer, including every branch trace lookup. The
// minimal DOM below rejects any id not found in the actual HTML.
const elements=new Map([...html.matchAll(/\bid="([\w-]+)"/g)].map(m=>[m[1],{
  setAttribute(k,v){this[k]=v;},style:{},dataset:{},addEventListener(){},scrollIntoView(){}}]));
const document={getElementById(id){assert(elements.has(id),id);return elements.get(id);}};
const test=read('test.js');
vm.runInNewContext(js+'\n'+test,{D:data,document,assert,console},{timeout:30000});
for(const [name,output] of [[file,html],['preview.svg',require('./preview')(data)]]){
  if(process.argv.includes('--check'))assert.equal(read(name),output,'rebuild with node demo/exchange/build.js');
  else fs.writeFileSync(path.join(__dirname,name),output);
}
console.log('PASS offline exchange and 12,288 checked bot decisions');
