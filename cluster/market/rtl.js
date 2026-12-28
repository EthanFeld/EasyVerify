'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {work,root}=require('../fabric/tools');
const {build,report}=require('.');
const {tape}=require('./policy');
const limits=require('./formal/bounds.json');
const fixtures={
  regular:tape,pivot:limits.bots[2].minPnl.tape,quiet:limits.minTrades.tape,
  maker:limits.bots[3].minPnl.tape,busy:limits.maxTrades.tape
};
const jobs=[
  ...Object.keys(fixtures).map(name=>[name,0,0]),
  ['skew1',1,0],['skew2',2,0],['notch',0,1],['lost',0,2],['corrupt',0,0],['late',3,0]
];
const prices=name=>fixtures[name]??tape;

function exec(dir,cmd,args){
  const env={...process.env};
  if(process.platform==='win32')env.TMP=env.TEMP=env.TMPDIR=dir;
  try{
    const out=execFileSync(cmd,args,{cwd:dir,env,windowsHide:true,encoding:'utf8',timeout:300000});
    if(out.trim())console.log(out.trim());
  }catch(e){if(e.stdout)console.error(e.stdout);throw e;}
}
function compile(dir,prove){
  build(dir);
  if(prove)exec(dir,process.execPath,[path.join(root,'formal/translation/prove.js'),'--batch',dir]);
  exec(dir,'iverilog',['-g2012','-s','tb','-o','tb.vvp',
    ...['src/ev_core.v','src/tt_um_easyverify.v','cluster/market/tb.sv']
      .map(file=>path.relative(dir,path.join(root,file)).replaceAll('\\','/'))]);
}

function run(dir,prove){
  compile(dir,prove);
  for(const [name,profile,fault] of jobs){
    const sub=path.join(dir,name);
    build(sub,prices(name));
    if(name==='corrupt')corrupt(sub);
    const tic=Date.now();
    console.log('Market',name);
    exec(sub,'vvp',['../tb.vvp','+profile='+profile,'+fault='+fault]);
    console.log('Captured',name,Date.now()-tic,'ms');
  }
}

// Change the loader stream itself. Keep exchange.bin as the good reference.
// This is the same single-bit seller grant mutation as the SAT witness.
function corrupt(sub){
  const file=path.join(sub,'images.hex');
  const words=fs.readFileSync(file,'utf8').trim().split(/\r?\n/);
  const index=1+require('./formal/tables').extract().pc;
  words[index]=((parseInt(words[index],16)^(1<<27))>>>0).toString(16);
  fs.writeFileSync(file,words.join('\n')+'\n');
}

function check(dir,write){
  const {score,checkFault,checkMutation,checkLate,openings}=require('./score');
  const images=build(),witnesses={};
  let reference;
  for(const [name,profile,fault] of jobs){
    const sub=path.join(dir,name);
    if(profile===3){checkLate(sub);continue;}
    if(name==='corrupt'){checkMutation(sub,dir);continue;}
    if(fault===2){checkFault(sub);continue;}
    const rounds=score(sub,prices(name),profile,images);
    if(name==='regular')reference=rounds;
    else if(fixtures[name])witnesses[name]=rounds;
    else assert.deepEqual(rounds,reference,'profile mismatch '+name);
    const n=rounds.filter(r=>r.price!==null).length;
    console.log('PASS',name,n,'trades, closing P&L',rounds.at(-1).pnl.join(', '));
  }
  assert.equal(witnesses.pivot.at(-1).pnl[2],limits.bots[2].minPnl.value);
  assert.equal(witnesses.maker.at(-1).pnl[3],limits.bots[3].minPnl.value);
  assert.equal(witnesses.quiet.filter(r=>r.code).length,limits.minTrades.value);
  assert.equal(witnesses.busy.filter(r=>r.code).length,limits.maxTrades.value);
  const result={...report(images,reference),witnesses};
  const json=JSON.stringify(result,null,2).replace(/\[\s+-?\d+(?:,\s+-?\d+)*\s+\]/g,x=>x.replace(/\s/g,''))+'\n';
  const file=path.join(__dirname,'results.json');
  if(write)fs.writeFileSync(file,json);
  else assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),result,'recorded market differs from RTL');
  const controls=path.join(__dirname,'faults.json'),records=openings(dir);
  if(write)fs.writeFileSync(controls,JSON.stringify(records,null,2)+'\n');
  else assert.deepEqual(JSON.parse(fs.readFileSync(controls,'utf8')),records,'fault replay differs from RTL');
  console.log('PASS 8 complete 24-wrapper runs and three failure controls');
}
if(require.main===module){
  const args=process.argv.slice(2);
  const replay=args.indexOf('--replay');
  const dir=replay<0?work('market'):path.resolve(args[replay+1]);
  if(replay<0)run(dir,args.includes('--prove'));
  check(dir,args.includes('--write'));
}
module.exports={fixtures,check,compile,exec,corrupt};
