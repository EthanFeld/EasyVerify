'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../../..');
const reference=process.argv[2]==='--reference';
const tag=reference?undefined:process.argv[2];
if (tag && !/^[a-zA-Z0-9_-]+$/.test(tag)) throw Error('expected new build tag');
const parent=path.join(root,'out/tang-grant');
fs.mkdirSync(parent,{recursive:true});
const cwd=tag ? path.join(parent,tag) : fs.mkdtempSync(path.join(parent,'sim-'));
if(tag)fs.mkdirSync(cwd);
console.log(cwd);
require('../cluster/serial')(cwd);
const serial=fs.readFileSync(path.join(__dirname,'../cluster/board.sv'),'utf8');
const end=serial.indexOf('module tang_cluster(');
assert(end>0 && serial.slice(0,end).includes('module serial_engine'));
fs.writeFileSync(path.join(cwd,'serial_engine.sv'),serial.slice(0,end).replace('`include "dimensions.vh"',''));
require('./generate').generate(cwd);
for (const name of ['../../../src/ev_core.v','../../../src/tt_um_easyverify.v',
    'network.sv','board.sv','verify.sv','../board.cst','../cluster/clock.sdc','build.tcl'])
  fs.copyFileSync(path.resolve(__dirname,name),path.join(cwd,path.basename(name)));
const inputs=Object.fromEntries(fs.readdirSync(cwd).filter(name=>
  name!=='verify.sv' && /\.(sv|v|vh|cst|sdc|tcl)$/.test(name)).sort().map(name=>[
  name,createHash('sha256').update(fs.readFileSync(path.join(cwd,name))).digest('hex')]));
fs.writeFileSync(path.join(cwd,'inputs.json'),JSON.stringify(inputs,null,2)+'\n');
if(reference){
  assert.deepEqual(inputs,require('./run.json').inputsSha256);
  console.log('PASS matched board input hashes');
}
function run(tool,args){
  try {process.stdout.write(execFileSync(tool,args,{cwd,timeout:180000,windowsHide:true}));}
  catch(e){if(e.stdout)process.stdout.write(e.stdout); throw e;}
}
run('iverilog',['-g2012','-s','verify','-o','verify.vvp','ev_core.v','tt_um_easyverify.v',
  'serial_engine.sv','network.sv','board.sv','verify.sv']);
run('vvp',['verify.vvp']);
if(reference){
  const {capture}=require('./run.json');
  const bytes=fs.readFileSync(path.join(__dirname,capture.file));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),capture.sha256);
  const log=JSON.parse(bytes);
  require('./check').replay(log);
  fs.writeFileSync(path.join(cwd,'rx.hex'),log.records.map(r=>r.raw).join('\n')+'\n');
  fs.copyFileSync(path.join(__dirname,'replay.sv'),path.join(cwd,'replay.sv'));
  run('iverilog',['-g2012','-s','replay','-o','replay.vvp','ev_core.v',
    'tt_um_easyverify.v','network.sv','replay.sv']);
  run('vvp',['replay.vvp']);
}
