'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const isa=require('../lib/isa');
const {step,wait,halt,assemble,loop}=isa;
const {build}=require('../ev');
const {check}=require('../lib/check');
const {simulate}=require('../lib/sim');
const {optimize}=require('../lib/optimizer');
const {tune,measure}=require('../lib/tune');
const config=require('../examples/spi-window.json');
const {spawnSync}=require('node:child_process');
const os=require('node:os');
const folder=path.resolve(__dirname,'..','examples');
const hardware=process.argv.includes('--rtl');
const full=process.argv.includes('--full');
const cases=[],summary={};
function vector(name,words,tx,t){
  if(hardware)cases.push({name,words,tx,...t});
}
const builds={};
for(const f of fs.readdirSync(folder).filter(f=>f.endsWith('.ev'))){
  const b=build(fs.readFileSync(path.join(folder,f),'utf8'));
  assert(b.words.length<=b.baseline.length&&b.baseline.length<=b.input.length);
  builds[f.slice(0,-3)]=b;
}
for(const key of ['input','baseline','words']){
  summary[key]=require('./protocols')((name,tx,pins)=>{
    const w=builds[name][key], t=simulate(w,tx,pins);
    if(key==='words'&&(full||tx%53===0))vector(name,w,tx,t);
    return {...t,rx:t.rx.at(-1)};
  });
}
assert.equal(builds.rz.words.length,3);
assert.equal(builds.rz.baseline.length,5);
for(const name of ['rz','burst']){
  for(let tx=0;tx<256;tx++){
    const pins=i=>(i*37+tx)&15;
    const {words,input}=builds[name];
    const t=simulate(words,tx,pins);
    const before=simulate(input,tx,pins);
    assert.deepEqual({...t,issued:0},{...before,issued:0});
    if(full||tx%23===0)vector(name,words,tx,t);
  }
}
summary.extraByteCases=512;
let rejected=0;
function reject(before,after){
  assert.throws(()=>check(before,after));
  rejected++;
}
for(const [name,idx,mask] of [
  ['spi',1,1],['spi',2,1<<16],['spi',2,1<<19],['spi',2,1<<9],['spi',1,1<<22],
  ['uart',0,1<<26],['uart',4,3<<20],['i2c',4,1],['i2c',4,1<<27],
  ['i2c',2,1<<20],['pulse',2,1<<27],['pulse',2,1],['pulse',1,1<<28]
]){
  const b=builds[name], bad=b.words.slice();
  bad[idx]=(bad[idx]^mask)>>>0;
  reject(b.input,bad);
}
const timeoutRotation=[step(1,1,1,0,1),wait(1,1,1),step(1,1,1),halt];
reject(timeoutRotation,[step(1,1,1),wait(1,1,1),step(1,1,1,0,1),halt]);
summary.seededChangesRejected=rejected;
for(const src of ['.times 3\nhalt','step 513 0 0\nhalt','step 0 0 0\nhalt','wait 0 0 65537\nhalt',
  'branch 1 1 end\nhalt\nend:','branch 0 1 missing\nhalt','step 1 0 1 mis\nhalt','step 1 2 3']){
  assert.throws(()=>assemble(src));
}
assert.throws(()=>isa.split([loop(step(2,0,0),2,2),halt]));
assert.throws(()=>isa.split([loop(step(2,0,0),1,3),loop(step(2,0,0),2,2),halt]));
assert.throws(()=>simulate([isa.branch(0,0,0),halt],0,()=>0,32),/cycle bound/);
assert.throws(()=>build('.times 64\nstep 1 1 1\nstep 1 0 1\n.end\n'+
  Array.from({length:75},(_,i)=>'step '+(i+1)+' '+(i&1)+' 1').join('\n')+'\nhalt'),/exceeds 64/);
const looping=build('head:\nstep 2 1 1\nstep 4 1 1\nbranch 2 0 head\nhalt');
const longLoop=simulate(looping.words,181,t=>t<25?0:4);
assert.equal(longLoop.cycles,29);
vector('poll',looping.words,181,longLoop);
for(const [name,w,tx,pins] of [
  ['full timeout',[step(1,15,15),wait(3,1,65536),halt],3,()=>0],
  ['last tick match',[wait(1,0,65536),halt],7,t=>t===65535?0:2],
  ['max repeat',[loop(step(512,1,1,1,1,4),1,16),halt],0xd3,t=>t&8],
  ['full image',[...Array(63).fill(step(1,0,0)),halt],0,()=>0]]){
  const t=simulate(w,tx,pins);
  assert.equal(t.fault,name==='full timeout');
  vector(name,w,tx,t);
}
let seed=0x45c0ffee;
function rand(n){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)%n;}
const trials=1000;
for(let n=0;n<trials;n++){
  const a=[];
  for(let k=1+rand(3);k;k--){
    const body=[];
    if(!rand(4))body.push(wait(rand(4),rand(2),1+rand(7)));
    for(let i=1+rand(5);i;i--)body.push(step(1+rand(9),rand(16),rand(16),rand(4),rand(2),rand(5)));
    for(let i=1+rand(3);i;i--)a.push(...body);
  }
  a.push(halt);
  const tx=rand(256), p=Array.from({length:1024},()=>rand(16)), pins=i=>p[i];
  const base=simulate(a,tx,pins);
  for(const strategy of ['peephole','search']){
    const {words}=optimize(a,strategy);
    check(a,words);
    const t=simulate(words,tx,pins);
    assert.deepEqual({...t,issued:0},{...base,issued:0});
    if(strategy==='search')vector('random '+n,words,tx,t);
  }
}
summary.randomPrograms=trials;
summary.seed='0x45c0ffee';

const tuning=tune(config);
assert.equal(tuning.attempted,288);
assert.deepEqual(tuning.frontier.map(x=>[x.size,x.period]),[[6,9],[7,7]]);
assert.throws(()=>tune({...config,latestValid:50}),/no feasible/);
let tunedChecks=0;
for(const cand of tuning.frontier){
  const {words,period,low,high}=cand;
  const c=config;
  assert(measure(words,c));
  for(let tx=0;tx<256;tx++)for(let lag=0;lag<=c.latestValid;lag++){
    const reply=(tx*173+137)&255;
    // Change the data on the latest permitted tick. Before then present
    // the opposite level, even when adjacent bits would be the same.
    const input=t=>{
      const k=t-c.frameGuard;
      if(k<0||k>=period*8)return 0;
      const b=(reply>>(7-Math.floor(k/period)))&1;
      return (k%period<lag?1-b:b)<<3;
    };
    const t=simulate(words,tx,input);
    assert.equal(t.rx.at(-1),reply);
    assert.equal(t.cycles,3*c.frameGuard+8*period+1);
    for(let b=0;b<8;b++){
      for(let k=0;k<low+high;k++){
        const i=c.frameGuard+b*period+k;
        assert.equal(t.oe[i],7);
        assert.equal(t.value[i],(k>=low?2:0)|((tx>>>(7-b))&1));
      }
    }
    if(full||tx%37===0)vector('tuned '+period,words,tx,t);
    tunedChecks++;
  }
}
summary.tunedChecks=tunedChecks;
if(hardware){
  summary.rtl=require('./cosim')(cases);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ev-host-'));
  try{
    const rtl=path.resolve(__dirname,'..','rtl');
    function launch(exe,args){
      const p=spawnSync(exe,args,{cwd:tmp,encoding:'utf8',windowsHide:true,timeout:60000});
      if(p.error)throw p.error;
      assert.equal(p.status,0,exe+' failed: '+p.status+' '+p.stderr+p.stdout);
      return p.stdout;
    }
    launch('iverilog',['-g2012','-s','tb_host','-o','host.vvp',...['ev_core.v','ev_top.v','tb_host.v'].map(f=>path.join(rtl,f))]);
    const result=launch('vvp',['host.vvp']);
    assert.match(result,/PASS host:/);
    summary.host=result.split(/\r?\n/)[0];
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
console.log(JSON.stringify(summary,null,2));
