'use strict';
// Run in the selected chip checkout. --build writes the offline viewer and
// summary to the adjacent audit checkout. Otherwise check both byte-for-byte.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const base = process.cwd(), audit = name => path.join(__dirname, name);
const [arg, models] = process.argv.slice(2);
const build = arg === '--build', routed = Boolean(arg && !build);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'ev-streams-'));
const {compact,emit} = require(path.join(base,'ev'));
const demo = name => path.join(base, 'protocols/burst', name);
const rev = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim().slice(0,7);
assert.match(rev,/^[a-f0-9]{7}$/);
function run(tool,args) {
  try {
    return execFileSync(tool,args,{cwd:tmp,windowsHide:true,encoding:'utf8',maxBuffer:8e6,timeout:1800000});
  } catch (e) { throw Error(e.message+'\n'+String(e.stdout||'').slice(-1000)); }
}
function record(sources) {
  run('iverilog',['-g2012','-s','observe','-o','capture.vvp',...sources,demo('tb_streams.v'),audit('observe.v')]);
  const log = run('vvp',['capture.vvp']);
  assert.match(log,/PASS 16 RGBW pixels with 64 UART exchanges and isolated stop fault/);
  const traces = [[],[]], active = [], counts = [];
  for (const line of log.split(/\r?\n/)) {
    const [tag,run,clk,word] = line.split(' ');
    if (tag==='EDGE') traces[+run].push([+clk,+word]);
    if (tag==='END') active[+run]=+clk;
    if (tag==='BLOCK') counts.push(+line.split('rx_bytes=')[1]);
  }
  assert.deepEqual(active,[44400,44400]);
  assert.deepEqual(counts,[64,13]);
  const values = traces.map(events=>{
    const v = new Uint8Array(44400);
    assert.equal(events[0][0],0);
    let last = -1;
    for (let j=0;j<events.length;j++) {
      const [clk,s]=events[j];
      assert(clk>last && clk<v.length && s>=0 && s<64);
      v.fill(s,clk,events[j+1]?.[0]??v.length);
      last=clk;
    }
    return v;
  });
  const [ok,bad] = values;
  const fault = bad.findIndex(v=>v&16);
  const led = bad.findIndex(v=>!(v&32))+1, uart = ok.findIndex(v=>!(v&32))+1;
  const start=[], channels=[], incoming=[], outgoing=[];
  const decode = (samples,mask,t) => {
    let byte=0;
    for(let bit=0;bit<8;bit++) if(samples[t+90+bit*60]&mask) byte |= 1<<bit;
    return byte;
  };
  for (let t=0;t<ok.length;t++) {
    assert.equal(ok[t]&1,bad[t]&1,'LED divergence at '+t);
    if (t>=fault) assert.equal(bad[t]&24,16,'UART must stay released after fault');
    if (t<led && !(t%75)) {
      let high=0;
      while (ok[t+high]&1) high++;
      assert.ok(high===18||high===36);
      if (!(t%600)) channels.push(0);
      channels[channels.length-1] = channels.at(-1)*2 + Number(high===36);
    }
    if (t>0 && t>=(start.at(-1)??-600)+600 && (ok[t-1]&4) && !(ok[t]&4)) {
      start.push(t);
      incoming.push(decode(ok,4,t));
      outgoing.push(decode(ok,2,t+3));
    }
  }
  assert.deepEqual([channels.length,start.length,led,uart],[64,64,38400,38741]);
  for(let k=0;k<64;k++) {
    assert.equal(channels[k], (k*73+19)&255);
    assert.equal(incoming[k],(k*149+37)&255);
    assert.equal(outgoing[k],(k*109+86)&255);
  }
  assert.equal(fault,start[counts[1]]+572);
  const summary={rev,led,uart,fault,good:counts[1],frames:start.length,pixels:channels.length/4};
  return {summary,start,channels,incoming,outgoing,traces};
}
try {
  for (const name of ['rgbw','uart-exchange']) {
    const {words} = compact(fs.readFileSync(demo(name+'.ev'),'utf8'));
    emit(path.join(tmp,name),words);
  }
  const result = record(['ev_core.v','tt_um_easyverify.v'].map(x=>path.join(base,'src',x)));
  if (routed) {
    const files=['sg13cmos5l_io/verilog/sg13cmos5l_io.v','sg13cmos5l_stdcell/verilog/sg13cmos5l_udp.v',
      'sg13cmos5l_stdcell/verilog/sg13cmos5l_stdcell.v'].map(x=>path.resolve(models,x));
    const gates=record(['-DGL_TEST','-DFUNCTIONAL','-DSIM',...files,path.resolve(arg)]);
    assert.deepEqual(gates,result);
    console.log('Gates PASS both captures match RTL across 88800 sampled clocks');
  }
  console.log('RTL PASS 16 RGBW pixels, 64 UART exchanges, 13 retained after the fault',result.summary);
  const html=fs.readFileSync(audit('viewer.html'),'utf8').replace('/* CAPTURE */null',JSON.stringify(result));
  const svg=require('./chart')(result.summary);
  for (const [name,body] of [['EasyVerify-Streams.html',html],['overlap.svg',svg]]) {
    if(build) fs.writeFileSync(audit(name),body);
    else assert.equal(fs.readFileSync(audit(name),'utf8')===body,true,'rebuild '+name);
  }
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
