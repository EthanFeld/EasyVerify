'use strict';
// End-to-end public pin test of the unmodified wrappers and external link.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {root,work,run}=require('../../cluster/fabric/tools');
const {build}=require('./program');
const {encode,decode,corpus,symbols,pcap,crc32}=require('./frames');
const cwd=work('ethernet');
const args=process.argv.slice(2);
const custom=args[0]==='--loopback';
if (custom) {
  assert(args.length>=2 && args.length<=11,'--loopback accepts 1 to 10 raw frame body files');
} else {
  assert(args.length===0 || (args.length===1 && ['--save','--check'].includes(args[0])),
    'Usage: node protocols/ethernet/test.js [--check | --save | --loopback file.body.bin ...]');
}
const inputs=custom ? args.slice(1).map(file=>fs.readFileSync(file)) : corpus();
const tick=16666; // integer ps, as in tb_link.sv
const pad=data=>decode(encode(data));
const hex=n=>n.toString(16);
const images=build(cwd);
const sample=encode(inputs[0]);

// Extend the terminal positive level to 250 ns in either final-bit case.
function line(halves) {
  return Buffer.concat([halves,Buffer.alloc(halves.at(-1)===1?4:5,1)]);
}
function expected(wire) {
  return Buffer.from(Array.from(line(symbols(wire))).flatMap(x=>[x,x,x]));
}

function external() {
  const cases=[], events=[];
  let seed=0x233e;
  function emit(state,ps) {
    assert(ps>0 && ps<2**30);
    events.push(hex(ps*4+state));
  }
  function add(name,halves,reason,data,ppm=0,jitter=0,tail=true) {
    const cells=tail ? line(halves) : halves;
    const interval=3*tick*(1+ppm/1e6);
    emit(0,580*tick+(cases.length*7877+119)%tick);
    let last=0;
    for (let i=0;i<cells.length;i++) {
      // Jitter is an edge displacement, never a random walk in frequency.
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const end=Math.round((i+1)*interval+(seed/2**32*2-1)*jitter);
      emit(cells[i],end-last);
      last=end;
    }
    cases.push({name,reason,data,bits:halves.length/2,ppm,jitter});
  }
  function good(name,input,ppm,jitter) {
    add(name,symbols(encode(input)),0,pad(input),ppm,jitter);
  }
  good('arp',inputs[0],100,0);
  good('empty-payload',inputs[1],-100,0);
  add('queue-full',symbols(encode(inputs[2])),7);
  good('ones',inputs[3],200,1200);
  good('alternating',inputs[4],-200,1200);
  good('all-bytes',inputs[5],0,2800);
  good('fast-peer',inputs[6],-10000,2000);
  good('slow-peer',inputs[7],10000,2000);
  // Two preamble bytes removed and three more half-pairs lost.
  add('late-acquisition',symbols(sample).subarray(38),0,pad(inputs[0]),450,700);
  const flip=(index,mask)=>{
    const changed=Buffer.from(sample);
    changed[index]^=mask;
    return symbols(changed);
  };
  add('corrupt-data',flip(18,1),6);
  add('corrupt-fcs',flip(sample.length-1,128),6);
  add('bad-sfd',flip(7,64),1);
  add('non-octet',symbols(sample).subarray(0,-2),3);
  for (const n of [59,1515]) {
    const packet=Buffer.alloc(n+12);
    sample.copy(packet,0,0,8);
    packet.writeUInt32LE(crc32(packet.subarray(8,-4)),n+8);
    add(n===59?'runt':'oversize',symbols(packet),n===59?4:5);
  }
  const missing=symbols(sample), illegal=symbols(sample);
  missing.fill(2,350,364);
  illegal[976]=3;
  add('missing-edges',missing,2);
  add('invalid-pair',illegal,2);
  add('truncated',symbols(sample).subarray(0,655),2,undefined,0,0,false);
  add('no-idle-tail',symbols(sample),2,undefined,0,0,false);
  add('overlong-tail',Buffer.concat([line(symbols(sample)),Buffer.alloc(5,1)]),2,undefined,0,0,false);
  good('resync',inputs[0],-5000,2400);
  return {cases,events};
}

function checkTx(file,tx,loop) {
  const edges=fs.readFileSync(file,'utf8').trim().split(/\r?\n/).map(l=>l.split(' ').map(Number));
  let start=0, previous=0, level=0, count=0, ticks=0, end=0, gap=Infinity;
  const pulses=[];
  let captured=[];
  for (const [at,pair] of edges) {
    if (level===0) start=at;
    else for (let t=previous;t<at;t++) captured.push(level);
    if (pair===0) {
      const data=Buffer.from(captured);
      if (data.length===6) {
        assert.deepEqual(data,Buffer.alloc(6,1),'normal link pulse');
        pulses.push(start);
      } else {
        const wire=encode(tx[count]);
        const want=expected(wire);
        const mismatch=want.findIndex((x,i)=>data[i]!==x);
        assert.equal(mismatch,-1,'TX '+count+' first mismatching tick '+mismatch+' of '+want.length);
        assert.equal(data.length,want.length,'end of TX '+count);
        if (end) gap=Math.min(gap,start-end);
        else if (loop) assert(start>=pulses.at(-1)+6+96,'frame interrupted a pulse');
        end=start+wire.length*48;
        count++;
        ticks+=data.length;
      }
      captured=[];
    }
    level=pair;
    previous=at;
  }
  assert.equal(count,tx.length);
  assert(gap>=576);
  if (loop) {
    assert(pulses.length>=4);
    for (let i=1;i<4;i++) assert.equal(pulses[i]-pulses[i-1],1024);
  }
  return {frames:count,activeTicks:ticks,minimumGap:count>1?gap:null,linkPulses:pulses.length};
}

function checkRx(file,cases,loop,dir) {
  const rows=fs.readFileSync(file,'utf8').trim().split(/\r?\n/);
  const valid=cases.filter(c=>c.reason===0);
  let events=0, payload=[];
  const captured=[], errors={}, intervals=[0,0,0], stress=[];
  for (const row of rows) {
    const [tag,...numbers]=row.split(' ');
    const [a,b,c,d,e]=numbers.map(Number);
    if (tag==='V') {
      const want=cases[events++];
      assert(want,'unexpected verdict '+row);
      assert.equal(a,want.reason,want.name+' verdict at '+row);
      if (a!==2) assert.equal(b,want.bits,want.name+' recovered bits');
      if (a) errors[want.name]=a;
      else {
        assert.equal(c+d+e,b-1);
        intervals[0]+=c;
        intervals[1]+=d;
        intervals[2]+=e;
        if (loop) assert.equal(c+e,0);
        if (Math.abs(want.ppm)===10000) {
          assert(Math.abs((e-c)-want.ppm*(b-1)*6/1e6)<2,'recovered phase drift');
          stress.push({peer:want.name,bits:b,periodOffsetPPM:want.ppm,
            jitterPS:want.jitter,short:c,nominal:d,long:e,netClockSlip:e-c});
        }
      }
    } else {
      assert.equal(tag,'B');
      const {name,data}=valid[captured.length];
      assert.equal(a,+(payload.length===0),name+' first');
      assert.equal(b,+(payload.length===data.length-1),name+' last');
      assert.equal(c,data.length,name+' length');
      assert.equal(d,data[payload.length],name+' byte '+payload.length);
      payload.push(d);
      if (b) {
        captured.push(Buffer.from(payload));
        payload=[];
      }
    }
  }
  assert.equal(events,cases.length);
  assert.equal(payload.length,0);
  assert.equal(captured.length,valid.length);
  if (!loop) assert.equal(stress.length,2);
  fs.writeFileSync(path.join(dir,'received.pcap'),pcap(captured));
  return {accepted:captured.length,bytes:captured.reduce((a,b)=>a+b.length,0),
    rejected:events-captured.length,errors,intervals,stress};
}

function test(loop) {
  const name=loop?'loopback':'independent';
  const dir=path.join(cwd,name);
  fs.mkdirSync(dir);
  const tx=loop?inputs:[...inputs].reverse();
  const {cases,events}=loop ?
    {cases:tx.map((x,i)=>({name:'loop '+i,reason:0,data:pad(x),bits:encode(x).length*8})),events:['0']} :
    external();
  const bytes=tx.flatMap(x=>Array.from(x,(v,i)=>hex((i===x.length-1?256:0)+v)));
  fs.writeFileSync(path.join(dir,'tx.hex'),bytes.join('\n')+'\n');
  fs.writeFileSync(path.join(dir,'peer.hex'),events.join('\n')+'\n');
  run(dir,'iverilog','-g2012','-I',cwd,'-s','tb_link','-o','test.vvp',
    '-Ptb_link.LOOP='+Number(loop),'-Ptb_link.BYTES='+bytes.length,'-Ptb_link.EVENTS='+events.length,
    path.join(root,'src/ev_core.v'),path.join(root,'src/tt_um_easyverify.v'),
    ...['ev_eth_mac.sv','ev_eth_link.sv','tb_link.sv'].map(f=>path.join(__dirname,f)));
  console.log(name,run(dir,'vvp','test.vvp').trim());
  return {tx:checkTx(path.join(dir,'tx.log'),tx,loop),rx:checkRx(path.join(dir,'rx.log'),cases,loop,dir)};
}
const report={txWords:images.tx.length,rxWords:images.rx.length,loopback:test(true)};
if (!custom) report.independent=test(false);
const json=JSON.stringify(report,null,2)+'\n';
fs.writeFileSync(path.join(cwd,'summary.json'),json);
console.log(json);
const snapshot=path.join(__dirname,'results.json');
if (args[0]==='--save') fs.writeFileSync(snapshot,json);
if (args[0]==='--check') assert.deepEqual(report,JSON.parse(fs.readFileSync(snapshot,'utf8')));
console.log('PASS full-duplex digital 10BASE-T');
