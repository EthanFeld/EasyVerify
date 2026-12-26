'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {build,rows}=require('./index');
const {token,data,transaction}=require('..');
const {compact,emit}=require('../../../ev');
const {simulate}=require('../../../lib/sim');
const root=path.resolve(__dirname,'../../..');
const dir=path.join(root,'out/usb-live');
const {serializer,feeder,receiver}=build(dir);
const fixed=compact(transaction(112,4).device).words;
emit(path.join(dir,'fixed'),fixed);
const all=process.argv.includes('--all-rtl');
const run=(cwd,tool,args)=>execFileSync(tool,args,{cwd,encoding:'utf8',timeout:480000,windowsHide:true});
const bits=x=>Array.from({length:8},(_,i)=>(x>>i)&1);

// Decode raw D+/D- values, independently of encode(), raw() and rows().
// CRC residue uses normal polynomial numbering, unlike the source generator.
function inspect(cells,packet) {
  assert.deepEqual(cells.slice(-3),[0,0,2]);
  const decoded=[],slots=[];
  let line=2, ones=0, stuff=0, tail=false;
  for (const state of cells.slice(0,-3)) {
    assert.ok(state===1 || state===2);
    const b=Number(state===line);
    line=state;
    tail=ones===6;
    if (tail) {
      assert.equal(b,0,'missing stuff transition');
      slots.push(0);
      stuff++;
      ones=0;
    } else {
      decoded.push(b);
      slots.push(2+b);
      ones=b ? ones+1 : 0;
    }
  }
  assert.notEqual(ones,6,'missing stuff bit before EOP');
  assert.deepEqual(decoded,[...bits(0x80),...packet]);
  const pid=decoded.slice(8,16).reduceRight((n,b)=>2*n+b,0);
  assert.equal((pid>>4)^(pid&15),15);
  if (pid===0x69 || pid===0xc3) {
    const isToken=pid===0x69;
    if (isToken) assert.equal(decoded.length,32);
    else assert.ok(decoded.length>=32 && decoded.length<=96);
    const width=isToken?5:16, mask=(1<<width)-1;
    let reg=mask;
    for (const b of decoded.slice(16)) {
      const out=reg>>(width-1);
      reg=(reg<<1)&mask;
      if (out!==b) reg^=isToken?5:0x8005;
    }
    assert.equal(reg,isToken?0x0c:0x800d,'CRC residue');
  } else {
    assert.ok([0x5a,0xd2,0x1e].includes(pid));
    assert.equal(decoded.length,16);
  }
  return {stuff,tail,slots};
}

const vectors=[];
const add=(packet,peer=0)=>vectors.push({packet,peer});
// Same fixed device, session and program before and after two valid
// alternate requests. Only 112.4 may trigger a NAK.
add(token(112,4),1);
add(token(113,4),2);
add(token(112,5),2);
add(token(112,4),1);
for (const pid of [0xd2,0x5a,0x1e]) add(bits(pid));
for (let n=0;n<=8;n++) {
  add(data(Array(n).fill(255)));
  add(data(Array(n).fill(0)));
  add(data(Array.from({length:n},(_,i)=>(n*73+i*37)&255)));
}
const short=vectors.length;
for (let i=0;i<256;i++) add(data([i]));
const common=vectors.length;
for (let address=0;address<128;address++)
  for (let endpoint=0;endpoint<16;endpoint++) add(token(address,endpoint));

// Independent source fixture for cycle simulation. Predict the request slots
// from the raw runs alone, then verify emitted strobe count, cells and CRC.
function exercise(packet) {
  const raw=[...bits(0x80),...packet];
  const offers=[];
  let consecutive=0;
  for (const bit of raw) {
    offers.push(bit);
    consecutive=bit?consecutive+1:0;
    if (consecutive===6) { offers.push(null); consecutive=0; }
  }
  const sim=simulate(serializer,0,t=>{
    const bit=offers[Math.floor(t/40)];
    return bit==null?0:4*Number(t%40<19 || bit);
  },6000);
  assert.equal(sim.fault,false);
  assert.equal(sim.cycles,(offers.length+4)*40+2);
  const cells=[];
  for (let i=0;i<offers.length+4;i++) {
    const offset=40*i;
    const value=sim.value[offset]&3;
    if (i) cells.push(value);
    for (let t=0;t<40;t++) {
      assert.equal(sim.oe[offset+t],i?11:8);
      assert.equal(sim.value[offset+t]&3,value);
      assert.equal(sim.value[offset+t]>>3,Number(i<=offers.length && offers[i]!==null && t<19));
    }
  }
  return inspect(cells,packet);
}

let maxStuff=0, tails=0;
for (const {packet} of vectors) {
  const {stuff,tail}=exercise(packet);
  maxStuff=Math.max(maxStuff,stuff);
  if (tail) tails++;
}
assert.ok(maxStuff>=10 && tails>0);
console.log('PASS '+serializer.length+'-word serializer, '+feeder.length+'-word feeder and '+
            receiver.length+'-word receiver');
console.log('PASS '+vectors.length+' interpreted packets incl. 2048 IN tokens, max '+
            maxStuff+' stuff bits, '+tails+' final stuff bits');

function test(half,packets) {
  const cwd=path.join(dir,'source-'+half);
  fs.mkdirSync(cwd,{recursive:true});
  for (const role of ['feeder','serializer','fixed','receiver'])
    fs.copyFileSync(path.join(dir,role+'.hex'),path.join(cwd,role+'.hex'));
  // Suppress a mandatory stuff transition, introduce SE1 and disturb
  // the second EOP zero. Only the listener sees the injected errors.
  const trials=[[20,3],[10,1],[43,2]].map(([damage,mask])=>
      ({packet:data([255]),peer:0,damage,mask})).concat(packets);
  const inputs=trials.map(({packet,peer,damage=-1,mask=0})=>{
    const bytes=rows(packet);
    assert.equal(bytes.length,(packet.length+8)/4+1);
    return [bytes.length,peer,damage,mask,...bytes.map(x=>x.toString(16))].join(' ');
  });
  fs.writeFileSync(path.join(cwd,'vectors.txt'),[trials.length,...inputs,''].join('\n'));
  run(cwd,'iverilog',['-g2012','-s','tb_live','-o','live.vvp',
      '-Ptb_live.SERIAL='+serializer.length,'-Ptb_live.FEED='+feeder.length,
      '-Ptb_live.RECEIVE='+receiver.length,
      '-Ptb_live.DEVICE='+fixed.length,
      path.join(root,'src/ev_core.v'),path.join(root,'src/tt_um_easyverify.v'),
      path.join(root,'protocols/target/tb_target.v'),path.join(__dirname,'tb_live.sv')]);
  let result;
  try { result=run(cwd,'vvp',['live.vvp','+HALF='+half]); }
  catch (e) { console.error(e.stdout); throw e; }
  assert.match(result,/PASS live serializer/);
  const traces=fs.readFileSync(path.join(cwd,'wire.txt'),'utf8').trimEnd().split(/\r?\n/);
  let line=0;
  function check(role,packet) {
    const record=traces[line++];
    assert.ok(record?.startsWith(role+' '),'wrong driver in trace line '+line);
    return inspect(Array.from(record.slice(2),Number),packet);
  }
  let tails=0;
  for (const {packet,peer,damage} of trials) {
    const {tail,slots}=check('S',packet);
    if (damage!==undefined) continue;
    if (tail) tails++;
    if (peer===1) check('D',bits(0x5a));
    assert.equal(traces[line++],'R '+slots.join(''),'wrong decoder output');
  }
  assert.equal(line,traces.length);
  assert.ok(tails>0);
  console.log('PASS '+packets.length+' real-wrapper packets, source half-period '+half+
              ' ps, '+tails+' final stuffing cases, 3 RX rejections, correct NAK, silence and recovery');
}
const smoke=[...vectors.slice(0,short),vectors[short+4],vectors[short+249]];
test(7000,smoke);
test(8333,all?vectors:vectors.slice(0,common).concat(vectors.slice(common).filter((_,i)=>i%37===0)));
test(11500,smoke);
