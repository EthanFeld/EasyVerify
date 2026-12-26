'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {trace}=require('../host');
const {encode}=require('../../../../protocols/usb');
const {serializer,receiver}=require('../../../../protocols/usb/live').build();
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
if(!tag)require('node:assert/strict').deepEqual(hashes,require('./build.json').inputsSha256);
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
const log=run('vvp',['verify.vvp']);
if(!log.includes('PASS external pad model '+vectors.length+' packets')) throw Error(log);
write('trace.txt',log.trimEnd());
process.stdout.write(log);
