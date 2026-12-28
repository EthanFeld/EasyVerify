'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {run,work}=require('../../../fabric/tools');
const {simulate}=require('../../../../lib/sim');
const {programs}=require('..');
const {schedule}=require('../../schedule');
const {extract,lookup}=require('../../formal/tables');
const {route,good,faulty,pc}=extract();
const out=work('market-scale-proof');

// Check every scheduled merge and exchange against the SAT input tables
// at one legal input delay. The separate timing checker handles arbitrary
// settled link delays and launch skew. The sampled values here come
// directly from the stock packed interpreter, not a schedule prediction.
function checkTables(){
  const pulse=(n,t)=>+(t>=0 && t<20 && n>=(t<10?2:1));
  let merges=0,tests=0;
  for(let d=3;d<=16;d++){
    const images=programs(d),{price,fill,period}=schedule(d);
    function trace(words,tx,pins){
      const r=simulate(words,tx,pins,period);
      assert(!r.fault && r.cycles===period);
      tests++;
      return r;
    }
    for(let h=1;h<=d;h++){
      const start=32*h,grant=fill-16*h;
      for(const pref of [0,1])for(const a of [0,1,2])for(const b of [0,1,2])for(const enable of [0,1]){
        const result=trace(images['merge'+h],pref,t=>{
          const k=t-3;
          const p=k>=0&&k<7?pref:k>=grant&&k<grant+16?enable:0;
          return p+2*pulse(a,k-start)+4*pulse(b,k-start);
        });
        const entry=route[pref*16+a*4+b];
        const hi=result.value[start+32]&1,lo=result.value[start+42]&1;
        assert(hi<=lo);
        assert.equal(hi+lo,entry>>2);
        assert.equal(result.value[grant+16]>>1,enable?entry&3:0);
      }
      merges++;
    }
    for(const a of [0,1,2])for(const b of [0,1,2]){
      const pins=t=>pulse(a,t-3-price+32)+2*pulse(b,t-3-price+32);
      const s=trace(images.exchange,0,pins);
      const announced=s.value[price];
      assert.equal(announced,good[a*4+b]);
      const looped=trace(images.exchange,0,t=>pins(t)+(t>=price+3?announced&12:0));
      assert.equal(looped.rx[period-1],announced>>2);
    }
  }
  assert.equal(merges,133);
  console.log('PASS',merges,'scheduled mergers and 14 exchanges agree with SAT tables,',tests,'packed traces');
}

function solve(tag,top,commands,auction=good){
  const cwd=path.join(out,tag),source=top==='service'?'service.sv':'book.sv';
  fs.mkdirSync(cwd);
  fs.copyFileSync(path.join(__dirname,source),path.join(cwd,source));
  fs.writeFileSync(path.join(cwd,'tables.vh'),lookup('route',route)+lookup('clear_market',auction));
  fs.writeFileSync(path.join(cwd,'prove.ys'),['read_verilog -sv '+source,
    'prep -top '+top+' -flatten','memory_map','opt -full','check -assert',...commands,''].join('\n'));
  run(cwd,'yosys','-Q','-q','-l','proof.log','-s','prove.ys');
  for(const c of commands)if(c.includes('-dump_vcd ')){
    assert(fs.statSync(path.join(cwd,c.split('-dump_vcd ')[1])).size>0);
  }
}

// A concrete tight example using arbitrary legal orders. Watch the last
// bidder. In phase t, buyer t has rank zero and seller t+1 supplies the
// share needed for the next round. The last two sellers are 0 and 1.
// Only two bids and one ask can be active. Follow each sparse path using
// the packed table. Empty sibling trees have already been proved inert.
function tight(depth){
  const n=2**depth,watch=n-1,held=new Uint8Array(n).fill(1);
  held[0]=held[watch]=0;
  function granted(i,peer,t){
    const split=31-Math.clz32(i^peer);
    let grant=1;
    for(let k=0;k<depth;k++){
      const right=(i>>k)&1,other=peer!==i && k===split?2:0;
      const address=((t>>k)&1)*16+(right?4*other+2:8+other);
      const entry=route[address];
      assert.equal(entry>>2,2);
      grant&=(entry>>right)&1;
    }
    return grant;
  }
  for(let t=0;t<n;t++){
    const seller=(t+1)%watch;
    assert(!held[watch] && !held[t] && held[seller]);
    assert.equal(good[10],11); // midpoint and both grants
    assert.equal(granted(watch,t,t),Number(t===watch));
    assert.equal(granted(t,watch,t),1);
    assert.equal(granted(seller,seller,t),1);
    held[t]=1;held[seller]=0;
  }
  assert.equal(held[watch],1);
}

checkTables();
solve('leaf','leaf',['sat -verify -prove ok 1 -show-ports']);
solve('step','merge_step',[
  ...['rank_ok','dominance','route_ok'].map(p=>'sat -verify -prove '+p+' 1 -show-ports'),
  'sat -falsify -prove maximal_tie 0 -show-ports -dump_vcd highest-id.vcd'
]);
solve('exchange','settlement',[
  'sat -verify -prove paired 1 -prove limits 1 -prove balanced 1 -show-ports',
  ...[0,1,2,3].map(n=>'sat -falsify -set code '+n+' -prove code '+((n+1)%4)+' -show-ports -dump_vcd price-'+n+'.vcd')
]);
console.log('PASS structural induction over arbitrary subtrees at heights 1..16, best price, full XOR rank, unique routing and paired settlement');
const both=' -set bid_raw 2 -set ask_raw 2 -set bid_id 0 -set ask_id 65535 -set offset 4';
solve('damaged','settlement',[
  'sat -verify'+both+' -prove grants 1 -prove price 100',
  'sat -falsify'+both+' -prove balanced 1 -show-ports -dump_vcd missing-seller.vcd'
],faulty);
console.log('PASS seller grant loss at base exchange PC',pc,'bit 27 breaks conservation across IDs 0 and 65535');
solve('wait','service',[
  'sat -verify -seq 1 -tempinduct -maxsteps 4 -set freeze 0 -prove ok 1',
  'sat -seq 10 -prove-skip 9 -falsify -set last_bit 2 -set choose 7 -set initial_phase 0 -set freeze 1'+
    ' -set own_raw 2 -set opposite_raw 2 -set siblings 42 -prove starved 0 -show-ports -dump_vcd starvation.vcd'
]);
for(let d=3;d<=16;d++)tight(d);
console.log('PASS temporal induction and tight examples, 8..65536 consecutive eligible slots. Beyond 64 slots assumes uninterrupted state and phase.');
