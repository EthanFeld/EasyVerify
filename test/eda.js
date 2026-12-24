'use strict';
// Check the full hardware envelope. Uses a private temporary directory, including
// for ABC, which treats '#' in some Windows temporary paths as a comment.
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),formal=path.join(root,'formal');
const temp=fs.mkdtempSync(path.join(root,'.eda-'));
const env={...process.env,TMP:temp,TEMP:temp,TMPDIR:temp};
if(process.platform==='win32'){
  const k=Object.keys(env).find(s=>s.toLowerCase()==='path');
  const dir=env[k].split(';').find(p=>fs.existsSync(path.join(p,'yosys.exe')));
  if(dir)env[k]=[dir,path.resolve(dir,'..','lib'),env[k]].join(';');
}
function run(exe,args,cwd=temp,vars=env){
  const p=spawnSync(exe,args,{encoding:'utf8',env:vars,cwd,timeout:180000,windowsHide:true,maxBuffer:8e6});
  if(p.error)throw p.error;
  if(p.status!==0)throw Error(exe+' exit '+p.status+'\n'+p.stderr+'\n'+p.stdout.slice(-2500));
  return p.stdout;
}
try{
  const version=run('yosys',['-V']).trim();
  const sat=run('yosys',['-Q','-s','prove.ys'],formal);
  const proof=sat.split(/\r?\n/).filter(s=>s.startsWith('PASS'));
  if(proof.length!==2)throw Error('formal check incomplete');
  const syn=run('yosys',['-Q','-p',[
    'read_verilog ../rtl/ev_core.v ../rtl/ev_top.v',
    'synth -flatten -top tt_um_easyverify','check -assert','stat',
    'write_verilog -noattr netlist.v'].join('; ')]);
  const stats=syn.slice(syn.lastIndexOf('=== tt_um_easyverify ===')).split(/\r?\n/);
  const count=stats.find(s=>/^\s*\d+ cells\s*$/.test(s));
  if(!count)throw Error('missing generic cell count');
  const cells=Object.fromEntries(stats.filter(s=>/^\s*\d+\s+\$/.test(s)).map(s=>{
    const [n,cell]=s.trim().split(/\s+/);return [cell,Number(n)];
  }));
  run('iverilog',['-g2012','-s','tb_host','-o','net.vvp',path.join(temp,'netlist.v'),
    path.join(root,'rtl','tb_host.v')],temp,process.env);
  const line=run('vvp',['net.vvp'],temp,process.env).split(/\r?\n/).find(s=>s.startsWith('PASS host:'));
  if(!line)throw Error('host test failed on generic netlist');
  console.log(JSON.stringify({version,proof,genericCells:parseInt(count,10),cells,
    genericNetlistTest:line},null,2));
}finally{fs.rmSync(temp,{recursive:true,force:true});}
