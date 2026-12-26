'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../../..');
const tag=process.argv[2];
if(tag && !/^[a-zA-Z0-9_-]+$/.test(tag)) throw Error('expected a new build tag');
const parent=path.join(root,'out/tang-blind');
fs.mkdirSync(parent,{recursive:true});
const cwd=tag?path.join(parent,tag):fs.mkdtempSync(path.join(parent,'sim-'));
if(tag) fs.mkdirSync(cwd);
console.log(cwd);
for(const f of ['../../../src/ev_core.v','../../../src/tt_um_easyverify.v',
  '../pll.v','../clock.sdc','../board.cst','bench.sv','board.sv','tb_bench.sv','build.tcl']){
  fs.copyFileSync(path.resolve(__dirname,f),path.join(cwd,path.basename(f)));
}
const inputs=Object.fromEntries(fs.readdirSync(cwd).filter(x=>x!=='tb_bench.sv').sort().map(f=>[
  f,createHash('sha256').update(fs.readFileSync(path.join(cwd,f))).digest('hex')]));
fs.writeFileSync(path.join(cwd,'inputs.json'),JSON.stringify(inputs,null,2)+'\n');
if(!tag)assert.deepEqual(inputs,require('./run.json').inputsSha256);
function run(exe,args){
  try{ process.stdout.write(execFileSync(exe,args,{cwd,windowsHide:true,timeout:180000})); }
  catch(e){if(e.stdout) process.stdout.write(e.stdout); throw e;}
}
run('iverilog',['-g2012','-s','tb_bench','-o','test.vvp','ev_core.v','tt_um_easyverify.v',
  'bench.sv','board.sv','tb_bench.sv']);
const cases=require('./vectors').cases();
const pack=bytes=>[...bytes,bytes.reduce((a,b)=>a^b,0)];
const pre=[69,86,66];
const smoke=pack([...pre,250,1,0,0,0,0,0,0,192]); // HALT only
const edgeCases=[
  {id:250,txBytes:smoke,expected:pack([...pre,250,0,0,1,0,1,0,0,0])},
  {id:250,txBytes:[...smoke.slice(0,-1),smoke.at(-1)^8],expected:pack([...pre,250,2,0,0,0,0])},
  {id:251,txBytes:pack([...pre,251,0,0,0,0]),expected:pack([...pre,251,2,0,0,0,0])},
  {id:252,txBytes:pack([...pre,252,64,0,0,0,...Array(255).fill(0),192]),
   expected:pack([...pre,252,0,0,64,0,1,0,0,0])}
];
const all=edgeCases.concat(cases);
const content=all.map(({id,txBytes,expected})=>{
  assert(txBytes.length<512 && expected.length<512);
  return [id,txBytes.length,expected.length,...txBytes,...expected].join(' ');
});
fs.writeFileSync(path.join(cwd,'cases.txt'),[all.length,...content,''].join('\n'));
run('vvp',['test.vvp']);
console.log('PASS',cases.length,'blind cases and',edgeCases.length,'transport controls');
