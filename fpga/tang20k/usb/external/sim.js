'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {trace}=require('../host');
const {encode}=require('../../../../protocols/usb');
const assert=require('node:assert/strict');
const live=require('../../../../protocols/usb/live');
const {compact}=require('../../../../ev');
const {serializer,receiver:original}=live.build();
// The external adapter first observes K and issues RUN, whereas the
// streaming test enters WAIT before the host starts. Center the sampling
// aperture for the adapter. Keep EVU01 and its evidence byte-identical.
const source=live.receiver().replace('step 18 0 0','step 15 0 0');
const {words:receiver}=compact(source);
assert.deepEqual(receiver.map((w,i)=>w===original[i]?null:i).filter(i=>i!==null),[1]);
assert.equal(original[1]-receiver[1],3);
const tag=process.argv[2];
if(tag && !/^[a-zA-Z0-9_-]+$/.test(tag)) throw Error('invalid build tag');
const out=path.resolve(__dirname,'../../../../out/tang-usb-ext');
fs.mkdirSync(out,{recursive:true});
const cwd=tag ? path.join(out,tag) : fs.mkdtempSync(path.join(out,'sim-'));
if (tag) fs.mkdirSync(cwd);
console.log(cwd);
function write(file,data){fs.writeFileSync(path.join(cwd,file),data+'\n');}
function rom(fn,words){
  const bytes=words.flatMap(x=>[0,8,16,24].map(i=>(x>>>i)&255));
  return ['localparam integer '+fn.toUpperCase()+'_BYTES='+bytes.length+';',
    'function automatic [7:0] '+fn+';input [7:0] i; begin case(i)',
    ...bytes.map((b,i)=>i+': '+fn+"=8'd"+b+';'),
    'default: '+fn+'=0; endcase end endfunction',
    'assign '+fn[0]+'i='+fn+'(index);'].join('\n');
}
write('codecs.vh',rom('rx',receiver)+'\n'+rom('tx',serializer));
for(const file of ['../../../../src/ev_core.v','../../../../src/tt_um_easyverify.v',
   '../../pll.v','../../clock.sdc','../control.sv','../link.sv','external.sv',
   'external.cst','build.tcl'])
  fs.copyFileSync(path.join(__dirname,file),path.join(cwd,path.basename(file)));
const hashes=Object.fromEntries(fs.readdirSync(cwd).sort().map(name=>[
  name,createHash('sha256').update(fs.readFileSync(path.join(cwd,name))).digest('hex')]));
write('inputs.json',JSON.stringify(hashes,null,2));
if(!tag)assert.deepEqual(hashes,require('./build.json').inputsSha256);
function cells(line) {
  if(line.length>128) throw Error('host vector too long');
  const packed=line.reduce((s,b,i)=>s | (BigInt(b) << BigInt(i*2)),0n);
  return line.length+",256'h"+packed.toString(16);
}
const bits=b=>Array.from({length:8},(_,i)=>(b>>>i)&1);
const vectors=trace().map(({line,rx,addr,cfg})=>{
  const reply=rx.length ? encode(rx.flatMap(bits)) : [];
  return 'exchange('+cells([...line,0,0,2])+','+cells(reply)+','+(addr+128*cfg)+');';
});
write('vectors.vh',vectors.join('\n'));
fs.copyFileSync(path.join(__dirname,'tb_external.sv'),path.join(cwd,'tb_external.sv'));
function run(tool,args){
  try {return execFileSync(tool,args,{cwd,encoding:'utf8',windowsHide:true,timeout:180000});}
  catch(e){if(e.stdout)process.stdout.write(e.stdout);throw e;}
}
run('iverilog',['-g2012','-s','tb_external','-o','verify.vvp','ev_core.v',
  'tt_um_easyverify.v','control.sv','link.sv','external.sv','tb_external.sv']);
const clocks=[666700, -4500, -4000, 4000, 4500].map(n=>
  n===666700 ? n : Math.round(666640*(1+n/1e6)));
const logs=[];
for(const ps of clocks){
  const log=run('vvp',['verify.vvp','+HOST_PS='+ps]);
  if(!log.includes('PASS external pad model '+vectors.length+' packets')) throw Error(log);
  logs.push(ps+' ps '+log.trimEnd());
  console.log(ps+' ps',log.split(/\r?\n/)[0]);
}
// Negative control compiled separately. Never overwrite the build inputs.
write('late.vh',rom('rx',original)+'\n'+rom('tx',serializer));
write('late.sv',fs.readFileSync(path.join(cwd,'link.sv'),'utf8').replace('"codecs.vh"','"late.vh"'));
run('iverilog',['-g2012','-s','tb_external','-o','late.vvp','ev_core.v',
  'tt_um_easyverify.v','control.sv','late.sv','external.sv','tb_external.sv']);
const late=require('node:child_process').spawnSync('vvp',
  ['late.vvp','+HOST_PS='+clocks[2]],{cwd,encoding:'utf8',windowsHide:true,timeout:180000});
assert.equal(late.status,1);
assert.match(late.stdout,/packet 2 bad turnaround 400/);
logs.push('EXPECTED original sample at '+clocks[2]+' ps: '+late.stdout.trimEnd());
console.log('PASS reproduced original late sample and missing SETUP data ACK');
write('trace.txt',logs.join('\n'));
