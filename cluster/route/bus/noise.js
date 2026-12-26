'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {work,copy,run}=require('../../fabric/tools');
const {hex}=require('../../../lib/isa');
const {simulate}=require('../../../lib/sim');
const {programs}=require('./programs');
const {hardened}=require('./majority');
const stable=hardened(), baseline=programs(true);

// Independent serial oracle. Arbitrary TX byte, all three-bit observation
// histories incl. both 2:1 majorities. Ignore everything except P1.
for(let history=0;history<8;history++) for(let data=0;data<256;data++){
  const allowed=[1,2,4].filter(b=>history&b).length>=2;
  const m=simulate(stable.tx,data,t=>t>=29 && t<=31?((history>>(t-29)&1)<<1):((t+data)&15));
  assert(!m.fault && m.cycles===334);
  const frame=512+(data<<1);
  for(let t=0;t<334;t++){
    const drive=allowed && t>=32 && t<332;
    assert.equal(m.oe[t],Number(drive));
    if(drive)assert.equal(m.value[t]&1,frame>>Math.floor((t-32)/30)&1);
  }
}
console.log('PASS 2048 local histories and payloads, words',baseline.tx.length,'->',stable.tx.length);

const cwd=work('grant-noise');
const write=(file,str)=>fs.writeFileSync(path.join(cwd,file),str+'\n');
copy(cwd,'ev_core.v','tt_um_easyverify.v');
fs.copyFileSync(path.join(__dirname,'bus_tb.sv'),path.join(cwd,'bus_tb.sv'));
const sensors=[0,1,2,3];
const cases=Array.from({length:384},(_,i)=>({
  mask:15-((i>>2)&15),bytes:sensors.map(k=>(i*37+65*k+9)&255)
}));
write('offers.hex',cases.map(({mask,bytes})=>
  Buffer.from(bytes).reverse().toString('hex')+mask.toString(16)).join('\n'));
run(cwd,'iverilog','-g2012','-s','bus_tb','-Pbus_tb.PAIRED=1',
  '-o','noise.vvp','ev_core.v','tt_um_easyverify.v','bus_tb.sv');

function test({a,b},negative) {
  write('images.hex',[...a,...b].flatMap(image=>{
    const words=image||[];
    return [words.length,...words,...Array(64-words.length).fill(0)].map(hex);
  }).join('\n'));
  const v=spawnSync('vvp',['noise.vvp','+noise'],{cwd,windowsHide:true,encoding:'utf8',timeout:180000});
  if(v.error) throw v.error;
  const log=v.stdout+v.stderr;
  write(negative?'collision.log':'filtered.log',log);
  if(negative){
    assert.notEqual(v.status,0);
    assert.match(log,/UART driver collision or unknown enable 9 row\s+3/);
    console.log('PASS one-sample control reproduced collision of senders 0 and 3 in slot 3');
    return;
  }
  assert.equal(v.status,0,log.slice(-600));
  assert.match(log,/PASS actual UART and tree pins/);
  const traces=log.split(/\r?\n/).filter(l=>l.startsWith('ROW '));
  assert.equal(traces.length,256);
  let frames=0, flips=0, mismatches=0;
  for(const [i,line] of traces.entries()){
    assert.match(line,/^ROW \d+ \d+ [0-9a-f] [0-9a-f] [0-9a-f]{2} [0-9a-f]{2}$/i);
    const [,s,r,...data]=line.split(' ');
    assert.equal(64*Number(s)+Number(r),i);
    const [observed,sender,rx,flags]=data.map(x=>parseInt(x,16));
    const {mask,bytes}=cases[i];
    const winner=sensors.map(rank=>(i&3)^rank).find(k=>mask&(1<<k));
    const idle=winner===undefined;
    const expected=idle?0:1<<winner;
    let bad=0;
    for(const k of sensors){
      const index=(i>>(2*k))&3;
      if(index) flips++;
      if(index===3) bad|=1<<k;
    }
    // The raw grant monitor on lane A still reads once, at tick 31.
    assert.equal(observed,expected^bad,'single-sample grant at '+i);
    if(observed!==expected) mismatches++;
    assert.equal(sender,expected,'actual wire owner at '+i);
    assert.equal(flags,idle?3:1);
    const decoded=parseInt(rx.toString(2).padStart(8,'0').split('').reverse().join(''),2);
    assert.equal(decoded,idle?255:bytes[winner]);
    if(!idle) frames++;
  }
  assert.deepEqual([frames,flips,mismatches],[240,768,175]);
  console.log('PASS 256 upset patterns,',flips,'flips,',mismatches,'corrupted raw vectors,',
    frames,'correct frames and 16 idle slots');
}
test(baseline,true);
test(stable,false);
