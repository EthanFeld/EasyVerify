'use strict';
// MAC-only scoreboard. No firmware clock phase assumptions. Node's zlib
// supplies the FCS oracle independently of the RTL and the Ethernet SDK.
const fs=require('node:fs');
const path=require('node:path');
const {crc32}=require('node:zlib');
// ABC treats # in some Windows temporary paths as a comment.
if (process.platform==='win32' && (process.env.TEMP+process.env.TMP).includes('#')) {
  const out=path.resolve(__dirname,'../../out');
  fs.mkdirSync(out,{recursive:true});
  process.env.TEMP=process.env.TMP=out;
}
const {work,run}=require('../../cluster/fabric/tools');
const cwd=work('ethernet-mac');
const preamble=Buffer.from('55555555555555d5','hex');
let seed=0xcab1e;
function random(n) {
  return Buffer.from(Array.from({length:n},()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed>>>24;
  }));
}
function packet(body) {
  const fcs=Buffer.alloc(4);
  fcs.writeUInt32LE(crc32(body));
  return Buffer.concat([preamble,body,fcs]);
}
function hex(data) { return Array.from(data,v=>v.toString(16)).join(' '); }
const tx=[],rx=[];
function transmit(source,miss=-1) {
  const n=Math.min(1514,miss<0?source.length:miss);
  const invalid=n!==source.length || n<14;
  const padded=Buffer.alloc(Math.max(n,60));
  source.copy(padded,0,0,n);
  const expected=packet(padded);
  if (invalid) expected[expected.length-4]^=1;
  tx.push([source.length,miss,expected.length,+invalid,hex(source),hex(expected)].join(' '));
}
function bits(bytes) {
  return Array.from({length:8*bytes.length},(_,i)=>(bytes[i>>3]>>(i&7))&1);
}
function receive(data,reason,body,codeAt=-1,endError=false) {
  const packed=Buffer.alloc(Math.ceil(data.length/8));
  data.forEach((bit,i)=>packed[i>>3]|=bit<<(i&7));
  rx.push([data.length,reason,Math.min(body.length,1515),codeAt,+endError,
    hex(packed),hex(body.subarray(0,1514))].join(' '));
}

for (const n of [14,15,59,60,61,512,1513,1514,1,13,1515,2444,60]) transmit(random(n));
for (const n of [1,13,14,59,60,61,1513]) transmit(random(n+9),n);
transmit(Buffer.alloc(100));
transmit(Buffer.alloc(64,0xff));

const sample=random(60), valid=bits(packet(sample)), empty=Buffer.alloc(0);
// Arbitrary start offsets and missing preamble octets.
for (let k=0;k<8;k++) receive([...Array(k).fill(0),...valid.slice(24)],0,sample);
receive(valid.slice(32),1,empty);
receive([],1,empty);
receive(valid.slice(0,80),4,empty);
const badSfd=valid.slice();
badSfd[60]^=1; // Break alternation without extending the preamble into data.
receive(badSfd,1,empty);
const embedded=Buffer.concat([random(12),preamble,packet(sample)]);
receive(bits(packet(embedded)),0,embedded); // Never resync inside a body.
for (const n of [1,59,60,61,1513,1514,1515,2250]) {
  const body=random(n);
  receive(bits(packet(body)),n<60?4:n>1514?5:0,body);
}
for (let k=1;k<=7;k++) receive([...valid,...Array(k).fill(1)],3,sample);
for (const bit of [64,65,191,512,543,...Array.from({length:32},(_,i)=>544+i)]) {
  const bad=packet(sample);
  bad[bit>>3]^=1<<(bit&7);
  receive(bits(bad),6,bad.subarray(8,-4));
}
receive(valid,2,sample,70); // Sticky Manchester decoder error.
receive(valid,2,sample,-1,true);
receive(valid,0,sample);    // Good after rejection, no reset.

fs.writeFileSync(path.join(cwd,'vectors.txt'),[tx.length,rx.length,...tx,...rx].join('\n')+'\n');
for (const file of ['ev_eth_mac.sv','tb_mac.sv'])
  fs.copyFileSync(path.join(__dirname,file),path.join(cwd,file));
run(cwd,'iverilog','-Wall','-g2012','-s','tb_mac','-o','mac.vvp','ev_eth_mac.sv','tb_mac.sv');
const log=run(cwd,'vvp','mac.vvp');
if (!log.includes('MAC PASS '+tx.length+' TX, '+rx.length+' RX')) throw Error(log);
console.log(log.trim());
if (process.argv.includes('--synth')) {
  run(cwd,'yosys','-q','-l','mac-synth.log','-p',
    'read_verilog -sv ev_eth_mac.sv; hierarchy -check; synth; check -assert; stat');
  console.log('MAC synthesis and structural checks passed.');
}
