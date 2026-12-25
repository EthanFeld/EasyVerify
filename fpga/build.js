'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {compact}=require('../ev');
const {transaction}=require('../protocols/usb');
const cwd=path.resolve(__dirname,'../out/ulx3s');
fs.mkdirSync(cwd,{recursive:true});
const env={...process.env,TMP:cwd,TEMP:cwd,TMPDIR:cwd};
if(process.platform==='win32') {
  const key=Object.keys(env).find(k=>k.toLowerCase()==='path');
  const bin=env[key].split(';').find(d=>fs.existsSync(path.join(d,'yosys.exe')));
  if(bin) env[key]=[bin,path.resolve(bin,'../lib'),env[key]].join(';');
}
function run(exe,args) {
  const vars=(exe==='iverilog'||exe==='vvp')?process.env:env;
  process.stdout.write(execFileSync(exe,args,{cwd,env:vars,timeout:300000,windowsHide:true,
    encoding:'utf8',maxBuffer:16000000}));
}
const images=transaction(109,1,[255]);
const rom=[];
for (const [side,prefix,size] of [['host',0,64],['device',1024,59]]) {
  const {words}=compact(images[side]);
  assert.equal(words.length,size);
  for(const w of words) for(let b=0;b<4;b++)
    rom.push(prefix|256|(w>>>(8*b)&255));
}
rom.push(1024|512,512);
assert.equal(rom.length,494);
fs.writeFileSync(path.join(cwd,'setup.hex'),rom.map(w=>w.toString(16)).join('\n')+'\n');
const sources=['../../src/ev_core.v','../../src/tt_um_easyverify.v','../../fpga/probe.v'];
run('iverilog',['-g2012','-s','tb','-o','tb.vvp',...sources,'../../fpga/tb.v']);
run('vvp',['tb.vvp']);
if(process.argv.includes('--route')) {
  run('ecppll',['-i','25','-o','60','--clkin_name','clk25','--clkout0_name','clk60',
    '--module','pll60','-f','pll.v']);
  run('yosys',['-ql','synth.log','-p','read_verilog '+sources.join(' ')+
    ' pll.v; synth_ecp5 -top ulx3s -json board.json; check -assert']);
  run('nextpnr-ecp5',['--25k','--package','CABGA381','--speed','6','--seed','42',
    '--freq','60','--json','board.json','--textcfg','board.config',
    '--lpf','../../fpga/ulx3s.lpf','--report','physical.json','--log','route.log']);
  const {fmax,utilization}=JSON.parse(fs.readFileSync(path.join(cwd,'physical.json')));
  const clocks=Object.values(fmax);
  assert.equal(clocks.length,1);
  assert(clocks[0].constraint>=59.99 && clocks[0].achieved>=60);
  run('ecppack',['board.config','board.bit']);
  console.log({fmax,logic:utilization.TRELLIS_COMB,ff:utilization.TRELLIS_FF,ram:utilization.DP16KD});
}
