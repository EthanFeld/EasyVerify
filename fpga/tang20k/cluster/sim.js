'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../../..');
const {generate}=require('../../../cluster/fabric/profile');
const reference=process.argv[2]==='--reference';
const tag=reference?undefined:process.argv[2], depth=Number(process.argv[3]||2);
if (tag && !/^[a-zA-Z0-9_-]+$/.test(tag) || ![1,2].includes(depth)) throw Error('expected TAG and depth 1 or 2');
const parent=path.join(root,'out/tang-cluster');
fs.mkdirSync(parent,{recursive:true});
const cwd=tag ? path.join(parent,tag) : fs.mkdtempSync(path.join(parent,'sim-'));
if (tag) fs.mkdirSync(cwd);
const p=generate(cwd,depth,'or',{},8);
console.log(cwd,p.nodes*2,'cluster nodes plus two serial nodes');
require('./serial')(cwd);
const sources=['src/ev_core.v','src/tt_um_easyverify.v',
  ...['launch','path','island','elastic','join','skew','forest'].map(n=>'cluster/fabric/'+n+'.sv'),
  'fpga/tang20k/cluster/board.sv','fpga/tang20k/cluster/verify.sv'];
for(const f of [...sources,'fpga/tang20k/board.cst','fpga/tang20k/cluster/clock.sdc','fpga/tang20k/cluster/build.tcl'])
  fs.copyFileSync(path.join(root,f),path.join(cwd,path.basename(f)));
if (reference) {
  const {createHash}=require('node:crypto');
  const assert=require('node:assert/strict');
  for(const [file,hash] of Object.entries(require('./run.json').inputsSha256)){
    const bytes=fs.readFileSync(path.join(cwd,file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,file);
  }
  console.log('PASS measured sources including UART and verified cluster images');
}
function run(cmd,args) {
  try {process.stdout.write(execFileSync(cmd,args,{cwd,timeout:300000,windowsHide:true}));}
  catch(e) {if(e.stdout)process.stdout.write(e.stdout); throw e;}
}
run('iverilog',['-g2012','-s','verify','-o','verify.vvp',...sources.map(f=>path.basename(f))]);
run('vvp',['verify.vvp']);
