'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {work,run}=require('../../fabric/tools');
const {extract,lookup}=require('./tables');
const {scenario}=require('../policy');
const {route,good,faulty,pc}=extract();
const dir=work('market-proof');

function solve(tag,top,queries,table=good){
  const cwd=path.join(dir,tag),source=top==='wallet'?'wallet.sv':'market.sv';
  fs.mkdirSync(cwd);
  fs.copyFileSync(path.join(__dirname,source),path.join(cwd,source));
  fs.writeFileSync(path.join(cwd,'tables.vh'),lookup('route',route)+lookup('clear_market',table));
  fs.writeFileSync(path.join(cwd,'prove.ys'),[
    'read_verilog -sv '+source,
    'prep -top '+top+' -flatten','memory_map','opt -full','check -assert',
    ...queries,''
  ].join('\n'));
  run(cwd,'yosys','-Q','-q','-l','proof.log','-s','prove.ys');
  const log=fs.readFileSync(path.join(cwd,'proof.log'),'utf8');
  assert(!/timed out|timeout reached/i.test(log));
  // Each -falsify below is an intentional reachability query.
  for(const q of queries)if(q.includes('-dump_vcd ')){
    assert(fs.statSync(path.join(cwd,q.split('-dump_vcd ')[1])).size>0);
  }
}

// The first row of the actual demo reaches the damaged midpoint path.
const first=scenario()[0];
assert.equal(first.code,2);
const mask=xs=>xs.reduce((m,x,i)=>m|(x<<i),0);
const bid=1<<first.buyer,ask=1<<first.seller;
const opening=' -set held '+mask(first.before)+' -set orders '+
  first.orders.reduce((n,x,i)=>n|(x<<(2*i)),0)+' -set offset '+(first.mid-96)+' -set phase '+first.phase;
const receipt=' -prove purchases '+bid+' -prove price '+first.price;
solve('market','market',[
  ...['paired','allocation','limits','conserved','spread']
    .map(p=>'sat -verify -prove '+p+' 1 -show-ports'),
  // The two-party cycle used as a tightness witness in both wallets.
  // Trader 0 crosses, trader 1 provides liquidity. No ties to break.
  'sat -verify -set held 154 -set orders 6 -set offset 8 -prove after_hold 153 -prove price 105',
  'sat -verify -set held 153 -set orders 6 -set offset 0 -prove after_hold 154 -prove price 95',
  'sat -verify -set held 153 -set orders 0 -set offset 4 -prove after_hold 153 -prove price 0',
  'sat -verify'+opening+receipt+' -prove sales '+ask+' -prove after_hold '+mask(first.after),
  ...[0,1,2,3].map(n=>'sat -falsify -set code '+n+' -prove code '+((n+1)%4)+
    ' -show-ports -dump_vcd outcome-'+n+'.vcd')
]);
console.log('PASS all order books, holdings, phases and references, best price, XOR ties, paired fills, limits, midpoint, cash and shares');

// One flipped P1 drive bit on a real, packed exchange STEP. Prices and
// both winning orders remain valid. The seller no longer receives a fill.
const fault=' -set held 154 -set orders 10 -set offset 4 -set phase 0';
solve('one-sided','market',[
  'sat -verify'+fault+' -prove purchases 1 -prove sales 0 -prove price 100 -prove after_hold 155',
  'sat -falsify'+fault+' -prove conserved 1 -show-ports -dump_vcd missing-sale.vcd',
  'sat -verify'+opening+receipt+' -prove sales 0 -prove after_hold '+(mask(first.before)^bid),
  'sat -falsify'+opening+' -prove conserved 1 -show-ports -dump_vcd opening.vcd'
],faulty);
console.log('PASS detected missing sale at exchange PC',pc,'bit 27, buyer 0 pays 100 and share count goes from four to five');
console.log('PASS opening mutation, buyer',first.buyer,'pays',first.price,'but seller',first.seller,'gets no fill');

const watch=' -set choose 7 -set initial_holding 154 -show phase,watch,misses,held,eligible,orders,fill';
solve('service','service',[
  'sat -verify -seq 1 -tempinduct -maxsteps 4 -set freeze 0 -prove ok 1',
  'sat -falsify -seq 9 -prove-skip 8 -set freeze 0'+watch+' -prove last_chance 0 -dump_vcd eighth.vcd',
  'sat -falsify -seq 10 -prove-skip 9 -set freeze 1'+watch+' -prove starved 0 -dump_vcd frozen.vcd'
]);
console.log('PASS service by eight consecutive eligible rounds, tight eighth slot and a violation with frozen phase');

// From a flat account, buy at 105 and sell at 95 in alternating rounds.
// Reverse the direction for an initially endowed account. Sit out round
// 64 in both cases. These are arbitrary legal orders, not strategy traces.
function extreme(start){
  let args=' -set seed '+start+' -set fill 1 -set-at 65 fill 0 -show rows,cash,held,fill,quote';
  for(let i=0;i<63;i++)args+=' -set-at '+(i+2)+' quote '+(i%2?0:10);
  const name=start?'high':'low';
  return 'sat -falsify -seq 66 -prove-skip 65'+args+' -prove '+name+' 0 -dump_vcd '+name+'.vcd';
}
solve('wallet','wallet',[
  'sat -verify -seq 1 -tempinduct -maxsteps 4 -prove safe 1',
  extreme(0),extreme(1)
]);
console.log('PASS 585..1415 cash per account from 1000 over 64 rows, both endpoints reachable under arbitrary eligible orders');
