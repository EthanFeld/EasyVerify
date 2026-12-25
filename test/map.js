
'use strict';
// Local engineering estimate. The shuttle flow is the source of timing and layout sign-off.
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'), path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
const library=process.argv[2];
if(!library)throw Error('Provide a path to the sg13cmos5l_stdcell directory containing lib/ and verilog/.');
const dir=fs.mkdtempSync(path.join(root,'.map-'));
const env={...process.env,TMP:dir,TEMP:dir,TMPDIR:dir};
if(process.platform==='win32'){
  const k=Object.keys(env).find(s=>s.toLowerCase()==='path');
  const bin=env[k].split(';').find(p=>fs.existsSync(path.join(p,'yosys.exe')));
  if(bin)env[k]=[bin,path.resolve(bin,'..','lib'),env[k]].join(';');
}
function run(exe,args){
  const opts={cwd:dir,encoding:'utf8',env:exe==='yosys'?env:process.env,windowsHide:true,maxBuffer:32e6,timeout:exe==="vvp"?900000:300000};
  const p=spawnSync(exe,args,opts);
  if(p.error)throw p.error;
  if(p.status!==0)throw Error(exe+' failed\n'+p.stdout.slice(-1400)+'\n'+p.stderr.slice(-1800));
  return p.stdout;
}
try{
  const hash=require('node:crypto');
  const inputs={};
  for(const name of ['lib/sg13cmos5l_stdcell_typ_1p20V_25C.lib','verilog/sg13cmos5l_udp.v','verilog/sg13cmos5l_stdcell.v']){
    const data=fs.readFileSync(path.resolve(library,name));
    inputs[name]=hash.createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
    fs.writeFileSync(path.join(dir,path.basename(name)),data);
  }
  const lib='sg13cmos5l_stdcell_typ_1p20V_25C.lib';
  const source=['../src/ev_core.v','../src/tt_um_easyverify.v'];
  const synthesis=[
    'read_verilog '+source.join(' '),
    'synth -flatten -noabc -top tt_um_easyverify',
    'dfflibmap -liberty '+lib,
    'abc -liberty '+lib+' -D 16666',
    'clean',
    'read_liberty -lib -ignore_miss_func '+lib,
    'check -assert',
    'stat -liberty '+lib,
    'write_verilog -noattr -noexpr -nodec -nohex netlist.v'
  ];
  const log=run('yosys',['-Q','-p',synthesis.join('; ')]);
  const stat=log.slice(log.lastIndexOf('=== tt_um_easyverify ==='));
  const area=Number(stat.match(/Chip area for module [^\n]*?:\s*([\d.]+)/)?.[1]);
  const cells=Object.fromEntries([...stat.matchAll(/^\s*(\d+)\s+(?:[\d.eE+?-]+\s+)?(sg13cmos5l_\w+)\s*$/gm)].map(m=>[m[2],+m[1]]));
  const total=Object.values(cells).reduce((a,b)=>a+b,0);
  if(!area||total<2000)throw Error('Unexpected stat:\n'+stat.slice(0,2200));
  // The mixed bench reads the exact firmware distributed to users.
  fs.mkdirSync(path.join(dir,'protocols','images'),{recursive:true});
  for(const file of ['combined-400.hex','uart-rx-115200.hex']){
    const image=path.join('protocols','images',file);
    fs.copyFileSync(path.join(root,image),path.join(dir,image));
  }
  function simulate(bench){
    run('iverilog',['-g2012','-DGL_TEST','-DFUNCTIONAL','-DSIM','-s',bench,'-o','mapped.vvp',
      'sg13cmos5l_udp.v','sg13cmos5l_stdcell.v','netlist.v','../rtl/'+bench+'.v']);
    const result=run('vvp',['mapped.vvp']).split(/\r?\n/).find(x=>x.startsWith('PASS'));
    assert(result,'no successful mapped simulation of '+bench);
    return result;
  }
  const gate=simulate('tb_host'),pair=simulate('tb_pair'),mixed=simulate('tb_mixed'),burst=simulate('tb_burst');
  const report={tool:run('yosys',['-V']).trim(),iverilog:run('iverilog',['-V']).split(/\r?\n/)[0],
    pairedFunctionalSimulation:pair,mixedFunctionalSimulation:mixed,burstFunctionalSimulation:burst,
    inputs,synthesis,cellCount:total,areaUm2:area,
    nominalTileAreaUm2:32*202*155,nominalAreaPercent:+(100*area/(32*202*155)).toFixed(2),
    mappedFunctionalSimulation:gate,cells,scope:'Pre-layout estimate. No placement, clock tree, routing, extraction or timing closure.'};
  console.log(JSON.stringify(report,null,2));
  if(process.argv.includes('--save'))fs.writeFileSync(path.join(root,'results','cmos5l.json'),JSON.stringify(report,null,2)+'\n');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
