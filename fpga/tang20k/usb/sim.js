'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {trace,verify}=require('./host');
const root=path.resolve(__dirname,'../../..');
const parent=path.join(root,'out/tang-usb');
fs.mkdirSync(parent,{recursive:true});
const reference=process.argv[2]==='--reference';
const tag=reference?undefined:process.argv[2];
if(tag && !/^[a-zA-Z0-9_-]+$/.test(tag)) throw Error('invalid build tag');
const cwd=tag ? path.join(parent,tag) : fs.mkdtempSync(path.join(parent,'sim-'));
if(tag)fs.mkdirSync(cwd);
console.log(cwd);
const write=(file,s)=>fs.writeFileSync(path.join(cwd,file),s+'\n');
const {serializer,receiver}=require('../../../protocols/usb/live').build();
function rom(fn,w){
  const bytes=w.flatMap(x=>[0,8,16,24].map(i=>(x>>>i)&255));
  return [`localparam integer ${fn.toUpperCase()}_BYTES=${bytes.length};`,
    `function automatic [7:0] ${fn};input [7:0] i; begin case(i)`,
    ...bytes.map((b,i)=>`${i}: ${fn}=8'd${b};`),
    `default: ${fn}=0; endcase end endfunction`,
    `assign ${fn[0]}i=${fn}(index);`].join('\n');
}
write('codecs.vh',rom('rx',receiver)+'\n'+rom('tx',serializer));
const frames=trace();
write('host.vh',[`localparam integer HOST_LAST=${frames.length-1};`,
  'function automatic [135:0] host;input [6:0] i; begin case(i)',
  ...frames.map(({line},i)=>{
    const v=line.reduce((x,s,j)=>x+(BigInt(s&1)<<BigInt(j)),0n);
    return `${i}: host={8'd${line.length+3},128'h${v.toString(16)}};`;
  }), 'default: host=0; endcase end endfunction'].join('\n'));
const rtl=['ev_core.v','tt_um_easyverify.v','control.sv','link.sv','bench.sv'];
for (const file of ['../../../src/ev_core.v','../../../src/tt_um_easyverify.v',
  'control.sv','link.sv','bench.sv','verify.sv','../pll.v','../board.cst','../clock.sdc',
  'board.sv','build.tcl'])
  fs.copyFileSync(path.resolve(__dirname,file),path.join(cwd,path.basename(file)));
const inputs=Object.fromEntries(fs.readdirSync(cwd).filter(n=>n!=='verify.sv').sort().map(name=>[
  name,createHash('sha256').update(fs.readFileSync(path.join(cwd,name))).digest('hex')]));
write('inputs.json',JSON.stringify(inputs,null,2));
if(reference) assert.deepEqual(inputs,require('./run.json').inputsSha256);
function run(tool,args){
  try {return execFileSync(tool,args,{cwd,encoding:'utf8',windowsHide:true,timeout:180000});}
  catch(e){if(e.stdout)process.stdout.write(e.stdout);throw e;}
}
run('iverilog',['-g2012','-s','tb_control','-o','control.vvp','control.sv',path.join(__dirname,'tb_control.sv')]);
process.stdout.write(run('vvp',['control.vvp']));
run('iverilog',['-g2012','-s','verify','-o','verify.vvp',...rtl,'board.sv','verify.sv']);
const text=run('vvp',['verify.vvp']);
write('trace.txt',text);
const records=text.split(/\r?\n/).filter(s=>s.startsWith('R '));
assert.equal(records.length,frames.length);
let n=0;
for(const [i,line] of records.entries()){
  const [,ordinal,raw]=line.split(' ');
  assert.equal(Number(ordinal),i);
  assert.match(raw,/^[a-f0-9]{40}$/);
  const b=Buffer.from(raw,'hex').reverse();
  try {const r=verify(frames[i],b); if(r.cells)n++;}
  catch(e){ console.error('FAIL',i,frames[i].label,raw); throw e; }
}
console.log('PASS',frames.length,'host packets,',n,'device responses,',frames.length-n,'silent slots');
if(reference) {
  const {observed}=require('./check').check();
  assert.deepEqual(observed,records.map(s=>s.split(' ')[2]));
  console.log('PASS FPGA observations match RTL, including timing and error flags');
}
