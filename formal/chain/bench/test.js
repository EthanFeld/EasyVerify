'use strict';
// Boundary profiles and faults in the recording itself. This test uses RTL
// only, so it can run before fetching any process-library files.
const assert=require('node:assert/strict');
const path=require('node:path');
const {root,work}=require('../../../cluster/fabric/tools');
const {compact}=require('../../../ev');
const {contract,generate}=require('../spec');
const {plan,monitor}=require('./controller');
const {replay,compare}=require('./index');
const files=['ev_core.v','tt_um_easyverify.v'].map(f=>path.join(root,'src',f));

function check(profile){
  const c=contract({...contract(),...profile});
  const {words}=compact(generate(c)),bytes=Buffer.alloc(words.length*4);
  words.forEach((word,i)=>bytes.writeUInt32LE(word,4*i));
  const schedule=plan(bytes,c);
  const trial=replay(work('spi-pins'),{bytes,files,contract:c});
  const {cases,trace}=trial;
  assert.equal(cases[0].idle,c.idleMin);
  assert.equal(cases[0].recoveryOf,null);
  assert.equal(cases.length,51);
  assert.equal(trial.exchanges,26);
  assert.equal(trial.faults,25);
  assert.equal(trial.stalls,17);
  assert.equal(trial.earlyDeselects,8);
  assert.equal(trial.recoveries,25);
  assert.equal(schedule.commands.filter(x=>x.op===0).length,1);
  assert.equal(schedule.commands.filter(x=>x.op===1).length,bytes.length);
  assert.equal(schedule.commands.filter(x=>x.op===2).length,cases.length);
  assert.equal(plan(bytes,c,{limit:1}).frames.length,1);
  const pending=new Set(['no-deselect']);
  for(let bit=0;bit<8;bit++)for(const edge of ['no-rise-','no-fall-','early-deselect-'])
    pending.add(edge+bit);
  for(const [i,f] of cases.entries()){
    if(f.kind==='exchange'){
      assert.equal(f.scenario,'transfer');
      assert.equal(f.rx,f.mosi);
      assert.equal(f.miso,f.reply);
      continue;
    }
    assert(pending.delete(f.scenario),'duplicate or unknown scenario '+f.scenario);
    assert.equal(cases[i+1].kind,'exchange','missing recovery');
    assert.equal(cases[i+1].recoveryOf,f.test);
    assert.equal(f.rx,f.mosi>>(8-f.captured),'wrong partial RX');
    assert.equal(f.miso,f.reply>>(8-f.sampleCycles.length),'wrong partial MISO');
    assert.equal(f.captured-f.sampleCycles.length,Number(f.kind==='deselect'));
    const deadline=f.kind==='deselect'?4:c.stallLimit+(f.kind==='no-deselect'?3:
      f.scenario==='no-rise-0'?5:4);
    assert.equal(f.faultCycle-f.faultStart,deadline);
    assert.equal(trace[f.deadline-1].uo_out,0x90);
    assert.equal(trace[f.deadline].uo_out,0x70);
    assert.equal(trace[f.deadline].uio_oe,0);
    assert.equal(trace[f.readCycle].uo_out,f.rx);
  }
  assert.equal(pending.size,0);

  let mutations=0;
  const reject=(tick,overrides,why)=>{
    const bad=trace.slice();
    bad[tick]={...trace[tick],...overrides};
    assert.throws(()=>monitor(bad,schedule,c),why);
    assert.throws(()=>compare(trial,{...trial,trace:bad}),new RegExp('pin mismatch at cycle '+tick+','));
    mutations++;
  };
  const first=cases[0];
  const t=first.sampleCycles[0]+1;
  reject(t,{uio_out:trace[t].uio_out^1,uio_in:trace[t].uio_in^1},/unexpected MISO/);
  reject(t,{uio_oe:3},/non-MISO/);
  reject(first.fallCycle+3,{uio_oe:1},/MISO enable/);
  reject(first.readCycle,{uo_out:0x69},/host RX/);
  const fault=name=>cases.find(f=>f.scenario===name);
  const early=fault('early-deselect-6');
  assert.equal(early.captured,7);
  assert.equal(early.rx,0x5a);
  reject(early.readCycle,{uo_out:0x2d},/host RX/); // dropped last captured bit
  reject(early.deadline,{uo_out:0x90},/late or absent fault/);
  const stall=fault('no-rise-0');
  reject(stall.deadline-1,{uo_out:0x70},/premature fault/);
  reject(stall.deadline,{uo_out:0x90},/late or absent fault/);
  const high=fault('no-fall-7');
  reject(high.deadline-1,{uio_oe:0},/MISO enable/);
  reject(high.readCycle,{uo_out:0},/host RX/);
  const tail=fault('no-deselect');
  reject(tail.fallCycle+3,{uio_oe:1},/MISO enable/);
  reject(tail.readCycle,{uo_out:0},/host RX/);
  reject(cases[tail.test].readCycle,{uo_out:tail.rx},/host RX/); // stale RX
  console.log('PASS public SPI pins, 25 deadlines and recoveries, stall limit',
    c.stallLimit,'and',mutations,'trace mutations');
}

check({idleMin:8,idleMax:8,halfMin:8,halfMax:8,tailMin:6,tailMax:6,stallLimit:8});
check({halfMin:8,halfMax:56,tailMin:6,tailMax:56,stallLimit:64});
