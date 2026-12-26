'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {work,copy,run}=require('../../fabric/tools');
const {hex}=require('../../../lib/isa');
const {programs}=require('./programs');
const {examples,allocate,certify,phase}=require('../calendar');

const quick=process.argv.includes('--quick');
const {depth,needs}=examples.sensors;
const reservation=certify(depth,needs,allocate(depth,needs));
const calendar=Array.from({length:reservation.period},(_,r)=>phase(reservation,r));
assert.deepEqual(calendar,[0,1,0,2,0,1,0,3]);
const sensors=[0,1,2,3];
const rows=Array.from({length:384},(_,i)=>{
  const test=Math.floor(i/64), r=i%64;
  const requests=test===0 ? r>>2 : 15;
  // Sensor k publishes one sample per four slots under uniform load.
  const data=sensors.map(k=>test===0 ? (r*17+53*k)&255 :
    test===5 ? (r*97+61*k)&255 : 64*k+(test-1)*16+(r>>2));
  return {requests,data};
});

function check(log,paired) {
  const scenarios=[0,...(quick?[]:[1,2,3,4]),5,...(paired?[6,7]:[])];
  assert.match(log,/PASS actual UART and tree pins/);
  const records=log.split(/\r?\n/).filter(l=>l.startsWith('ROW '));
  assert.equal(records.length,64*scenarios.length);
  const payloads=new Set(),counts={},clocks={};
  let nominal=0,empty=0;
  const results=[];
  for (const test of scenarios) {
    const earned=[0,0,0,0],wait=[0,0,0,0];
    const ticks=Number(log.match(new RegExp('CYCLES '+test+' (\\d+)'))[1]);
    assert.equal(ticks,paired ? (test<=5 ? 22673 : 21770) : 22144);
    clocks[test]=ticks;
    for(let r=0;r<64;r++) {
      const line=records.shift();
      assert.match(line,/^ROW \d+ \d+ [0-9a-f] [0-9a-f] [0-9a-f]{2} [0-9a-f]{2}$/i);
      const [,t,index,...rest]=line.split(' ');
      assert.equal(Number(t),test);assert.equal(Number(index),r);
      const [grant,driver,d,flags]=rest.map(x=>parseInt(x,16));
      const phase=test<5 ? r%4 : calendar[r%8];
      const {requests,data}=rows[Math.min(5,test)*64+r];
      const winner=sensors.map(rank=>phase^rank).find(s=>requests>>s&1);
      const idle=winner===undefined;
      const expected=idle ? 0 : 1<<winner;
      assert.equal(grant,expected,'wrong grant on '+line);
      assert.equal(driver,grant,'wrong driver on '+line);
      assert.equal(flags,test===6 && r===13 ? 0 : idle ? 3 : 1);
      const byte=parseInt(d.toString(2).padStart(8,'0').split('').reverse().join(''),2);
      assert.equal(byte,test===6 && r>=13 ? 0 : idle ? 255 : data[winner],
        'wrong committed byte on '+line);
      for (const s of sensors) {
        if (s===winner) earned[s]++;
        wait[s]=s===winner || !(requests>>s&1) ? 0 : wait[s]+1;
        assert(wait[s]<(test<5 ? 4 : [2,4,8,8][s]),'continuous requester starved');
      }
      if(test<=5) {
        if(idle) empty++; else nominal++;
        if(test>=1 && test<=4) payloads.add(byte);
        results.push([test,r,driver,byte,flags]);
      }
    }
    if(test>=5) assert.deepEqual(earned,[32,16,8,8]);
    else if(test>=1) assert.deepEqual(earned,[16,16,16,16]);
    else assert.deepEqual(earned,[15,15,15,15]);
    counts[test]=earned;
  }
  assert.equal(payloads.size,quick?0:256);
  assert.equal(empty,4);
  return {nominal,empty,payloads:payloads.size,counts,clocks,results};
}

const base=work('grant-bus');
const both=[];
for (const paired of [true,false]) {
  const mode=paired?'paired':'separate';
  const cwd=path.join(base,mode);
  fs.mkdirSync(cwd);
  const write=(f,s)=>fs.writeFileSync(path.join(cwd,f),s+'\n');
  const {a,b,proof}=programs(paired);
  const images=[...a,...b].flatMap(w=>{
    const words=w||[];
    assert(words.length<=64);
    return [words.length,...words,...Array(64-words.length).fill(0)].map(hex);
  });
  write('images.hex',images.join('\n'));
  write('proof.json',JSON.stringify(proof,null,2));
  write('offers.hex',rows.map(({requests,data})=>
    Buffer.from(data).reverse().toString('hex')+requests.toString(16)).join('\n'));
  copy(cwd,'ev_core.v','tt_um_easyverify.v');
  fs.copyFileSync(path.join(__dirname,'bus_tb.sv'),path.join(cwd,'bus_tb.sv'));
  run(cwd,'iverilog','-g2012','-s','bus_tb','-Pbus_tb.PAIRED='+Number(paired),
    '-o','bus.vvp','ev_core.v','tt_um_easyverify.v','bus_tb.sv');
  const log=run(cwd,'vvp','bus.vvp',...(quick?['+quick']:[]));
  write('run.log',log);
  const {nominal,empty,payloads,counts,clocks,results}=check(log,paired);
  write('results.json',JSON.stringify({nominal,empty,payloads,counts,clocks,results},null,2));
  both.push(results);
  console.log('PASS',mode,a.length,'wrappers,',nominal,'frames,',empty,
    'empty slots, weighted service',counts[5],clocks[0],'cycles / 64 including host');
  if(paired) console.log('PASS corrupted stop at row 13, 13 data bytes retained, 64 flag rows, clean replay');
}
assert.deepEqual(...both);
console.log('PASS matching public grants, drivers, bytes and flags in both topologies');
