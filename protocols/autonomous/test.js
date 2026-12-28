'use strict';
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {build,profile,rows,read}=require('./index');
const {hex}=require('../../lib/isa');
const root=path.resolve(__dirname,'../..');
const args=process.argv.slice(2);
const all=args.includes('--all-rtl');
const routed=args[0]==='--routed';
if (!(routed ? args.length===3 : args.every(x=>['--all-rtl','--prove'].includes(x))))
  throw Error('Usage: node protocols/autonomous/test.js [--all-rtl] [--prove] | --routed NETLIST LIBS');
const parent=path.join(root,'out/autonomous');
fs.mkdirSync(parent,{recursive:true});
const dir=fs.mkdtempSync(path.join(parent,'run-'));
console.log('CRC run in',dir);
function run(tool,argv) {
  try {
    return execFileSync(tool,argv,{cwd:dir,encoding:'utf8',windowsHide:true,
      timeout:routed||all?1800000:480000});
  } catch(e) {
    console.error(String(e.stdout||'').slice(-1200));
    throw e;
  }
}
const images=build(dir);
const {reducer,coefficients}=images;
const rtl=['src/ev_core.v','src/tt_um_easyverify.v'].map(f=>path.join(root,f));
const sources=routed ? require('../../challenge/routed')(args[1],args[2]) : rtl;
fs.writeFileSync(path.join(dir,'images.hex'),reducer.concat(coefficients).map(hex).join('\n')+'\n');
if (args.includes('--prove'))
  console.log(run(process.execPath,[path.join(root,'formal/translation/prove.js'),'--batch',dir]).trim());

// Independent normal-order polynomial division. The generator propagates
// formal variables through a reflected shift register. This oracle only
// checks the resulting codeword, including the returned bits.
function valid(width,bits) {
  const top=1<<(width-1), mask=top*2-1;
  let r=mask;
  for(const bit of bits) {
    const out=Number((r&top)!==0);
    r=(r<<1)&mask;
    if (out!==bit) r^=width===5?5:0x8005;
  }
  return r===(width===5?0x0c:0x800d);
}
const bits=(x,n=8)=>Array.from({length:n},(_,i)=>(x>>>i)&1);
const cases=[], modes=new Map();
function add(width,field,received) {
  const key=[width,field.length,!!received].join('/');
  if (!modes.has(key)) modes.set(key,profile(width,field.length,!!received));
  const layout=modes.get(key);
  const bytes=rows(layout,field,received);
  assert.equal(bytes.length,2*layout.masks.length);
  assert.deepEqual(bytes.filter((_,i)=>i%2),layout.masks);
  const c={width,field,received,layout,bytes};
  cases.push(c);
  return c;
}
const token=(a,e)=>add(5,bits(a|(e<<7),11));
// Same field on both sides of a bad coefficient. The device which
// recognizes IN 112.4 should ignore only the middle request.
token(112,4);
const bad=token(112,4);
bad.bytes[1]^=0x10;
token(112,4);
for (const [a,e] of [[0,0],[1,1],[127,15],[109,1],[126,7],[32,10]]) token(a,e);
for (const p of [[],[0],[255],[0x55],[0x96],[0,0],[255,255],[0x5a,0xc3],[0,0,0],
                  [0xde,0xad,0xbe],[255,255,255],[1,128,254]])
  add(16,p.flatMap(x=>bits(x)));
const sample=cases.length;
const exhaustive=all ? 2048 : 0;
for (let x=0;x<exhaustive;x++) token(x&127,x>>7);
if (all) for (let x=0;x<256;x++) add(16,bits(x));
const generated=cases.length;
// Independent known-good suffixes for the checker. No suffix is ever
// supplied to a generation case.
const reference=require('../usb');
for (const [width,body] of [[5,reference.token(112,4)],...[[],[255],[1,2],[0xde,0xad,0xbe]]
    .map(p=>[16,reference.data(p)])]) {
  const field=body.slice(8,-width), crc=body.slice(-width);
  add(width,field,crc);
  // A zero-length DATA packet has no payload bit to flip. Exercise both
  // ends of its CRC. Check this selection even on the full RTL sweep.
  const selected=new Set([0,field.length||width-1]);
  assert.equal(selected.size,2,'duplicate routed fault positions');
  for(const i of selected)assert(i>=0&&i<field.length+width);
  for(let i=0;i<field.length+width;i++) {
    if (routed && !selected.has(i)) continue;
    const altered=field.concat(crc);
    altered[i]^=1;
    assert(!valid(width,altered),'fault must change the expected USB residue');
    add(width,altered.slice(0,-width),altered.slice(-width));
  }
}
assert.equal(cases.length-generated,5+(routed?10:128),'incomplete CRC fault suite');
assert.throws(()=>profile(16,32),/zero to three/);
assert.throws(()=>rows(profile(5,11),[0]),/field/);
assert.throws(()=>read(profile(5,11),[1]),/incomplete/);
const vectors=cases.map(({bytes})=>[bytes.length/2,...bytes.map(x=>x.toString(16))].join(' '));
fs.writeFileSync(path.join(dir,'rows.txt'),[cases.length,...vectors,''].join('\n'));
run('iverilog',['-g2012','-s','tb_crc','-o','crc.vvp','-Ptb_crc.A='+reducer.length,
  '-Ptb_crc.B='+coefficients.length,...sources,path.join(__dirname,'tb_crc.sv')]);
const log=run('vvp',['crc.vvp']);
assert.match(log,/PASS paired CRC/);
const rx=fs.readFileSync(path.join(dir,'rx.txt'),'utf8').trim().split(/\r?\n/);
assert.equal(rx.length,cases.length);
let good=0, rejected=0;
const packets=[];
for (const [i,c] of cases.entries()) {
  const {width,layout,field,received}=c;
  const result=read(layout,Array.from(rx[i],Number));
  if (received) {
    assert.equal(!result.some(Boolean),valid(width,field.concat(received)),'checker verdict '+i);
    if (result.some(Boolean)) rejected++;
    else good++;
  } else {
    assert.equal(valid(width,field.concat(result)),c!==bad,'generated CRC '+i);
    if (i<sample) packets.push(bits(width===5 ? 0x69 : 0xc3).concat(field,result));
  }
}
assert.equal(good,5);
assert.equal(rejected,routed?10:128);
assert.deepEqual(packets[0],packets[2]);
assert.deepEqual(packets[1],packets[0].map((v,i)=>v^Number(i===19)));
console.log(log.split(/\r?\n/)[0]);
console.log('PASS',generated-1,'generated CRCs and one damaged coefficient,',
  good,'valid packets and',rejected,'one-bit corruptions checked in firmware');
if (all) console.log('PASS all 2048 IN fields and all 256 one-byte DATA payloads');
if (!routed) require('./wire')(dir,rtl,run,packets,valid);
