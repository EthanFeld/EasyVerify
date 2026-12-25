'use strict';
// Fast local consistency checks. These do not invoke or replace TT precheck.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const info=read('info.yaml'),cfg=JSON.parse(read('src/config.json'));
assert.match(info,/^yaml_version: 6$/m);assert.match(info,/^  tiles: "8x4"$/m);
assert.match(info,/^  top_module: "tt_um_easyverify"$/m);
assert.match(info,/^  clock_hz: 60000000$/m);
assert(cfg.CLOCK_PERIOD<=1e9/60000000&&cfg.CLOCK_PERIOD>=16.66);
assert.equal(cfg.CLOCK_PORT,'clk');assert.equal(cfg.RUN_LINTER,1);
for(const group of ['ui','uo','uio'])for(let i=0;i<8;i++)
  assert(info.includes('  '+group+'['+i+']: "'));
const files=['ev_core.v','tt_um_easyverify.v'];
assert.deepEqual([...info.matchAll(/^    - "(.+)"$/gm)].map(m=>m[1]),files);
assert(read('test/Makefile').includes('PROJECT_SOURCES = '+files.join(' ')));
assert.equal(read('src/ev_core.v'),read('rtl/ev_core.v'));
assert.equal(read('src/tt_um_easyverify.v'),read('rtl/ev_top.v'));
const workflow=read('.github/workflows/gds.yaml');
for(const name of ['','/precheck','/gl_test'])assert(workflow.includes('tt-gds-action'+name+'@ttihp27a'));
assert(workflow.includes('pdk: ihp-sg13cmos5l'));
for(const section of ['How it works','How to test','External hardware'])assert(read('docs/info.md').includes('## '+section));
const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ev-test-'));
function run(tool,args){
  const p=spawnSync(tool,args,{cwd:root,encoding:'utf8',timeout:120000,windowsHide:true});
  if(p.error)throw p.error;
  if(p.status!==0)throw Error(p.stdout+p.stderr);
  return p.stdout;
}
try{
  for(const bench of ['tb_host','tb_pair','tb_mixed','tb_burst']){
    const image=path.join(tmp,bench+'.vvp');
    run('iverilog',['-g2012','-s',bench,'-o',image,...files.map(f=>'src/'+f),'rtl/'+bench+'.v']);
    const out=run('vvp',[image]); assert.match(out,/PASS/);console.log(out.trim());
  }
  run('iverilog',['-g2012','-s','tb','-t','null',...files.map(f=>'src/'+f),'test/tb.v']);
  console.log('PASS release files, metadata, RTL mirrors and bench elaboration');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
