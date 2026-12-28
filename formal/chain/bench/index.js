'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {plan,monitor}=require('./controller');

const fields=['cycle','test','ui_in','uio_in','uo_out','uio_out','uio_oe'];

function run(cwd,exe,args){
  // Prefer the OSS CAD Suite pair on Windows. Older standalone Icarus
  // releases can leave the IHP cells' delayed clock pins undriven.
  const env={...process.env};
  let command=exe;
  if(process.platform==='win32'){
    const key=Object.keys(env).find(k=>k.toLowerCase()==='path');
    const bin=env[key].split(';').find(p=>p&&['yosys','iverilog','vvp'].every(
      tool=>fs.existsSync(path.join(p,tool+'.exe'))));
    if(bin){
      env[key]=[bin,path.resolve(bin,'../lib'),env[key]].join(';');
      command=path.resolve(bin,exe+'.exe');
    }
  }
  const r=spawnSync(command,args,{cwd,env,windowsHide:true,encoding:'utf8',
    timeout:300000,maxBuffer:16*1024*1024});
  const log=path.join(cwd,exe+'.log');
  fs.writeFileSync(log,(r.stdout||'')+(r.stderr||''));
  if(r.error)throw r.error;
  if(r.status!==0)throw Error(exe+' failed. See '+log+'\n'+
      (r.stdout||'').slice(-800)+(r.stderr||'').slice(-800));
}

function decode(csv){
  const [header,...rows]=csv.trimEnd().split('\n');
  assert.equal(header,fields.join(','),'unexpected trace header');
  return rows.map((line,i)=>{
    const numbers=line.split(',');
    assert(numbers.length===fields.length&&numbers.every(x=>/^\d+$/.test(x)),
      'invalid trace at cycle '+i+': '+line);
    return Object.fromEntries(fields.map((k,j)=>[k,Number(numbers[j])]));
  });
}

function format(f){
  const hex=n=>'0x'+n.toString(16).padStart(2,'0');
  const label=[f.test,f.scenario,'cycles',f.firstCycle+'..'+f.lastCycle];
  return label.concat(f.faultCycle===null?
    ['MOSI',hex(f.mosi),'host RX',hex(f.rx),'reply',hex(f.reply),'sampled MISO',hex(f.miso)]:
    ['fault',f.faultCycle,'deadline',f.deadline,'MISO released','prefix bits',f.captured,'host RX',hex(f.rx)]).join(' ');
}

function replay(dir,{bytes,files,defines=[],contract,limit=8}){
  const schedule=plan(bytes,contract,{limit});
  const input=schedule.stimuli.map(s=>[s.test,s.host,s.port].join(' '));
  fs.writeFileSync(path.join(dir,'stimulus.txt'),input.join('\n')+'\n');
  run(dir,'iverilog',['-g2012','-s','spi_pins','-o','spi.vvp',
    ...defines.map(d=>'-D'+d),...files,path.join(__dirname,'pins.sv')]);
  run(dir,'vvp',['spi.vvp','+count='+input.length,'+half='+Math.round(5e11/contract.clockHz)]);
  const csv=fs.readFileSync(path.join(dir,'trace.csv'),'utf8').replace(/\r\n/g,'\n');
  const trace=decode(csv);
  const cases=monitor(trace,schedule,contract);
  fs.writeFileSync(path.join(dir,'exchanges.log'),cases.map(format).join('\n')+'\n');
  const faults=cases.filter(f=>f.kind!=='exchange');
  const earlyDeselects=faults.filter(f=>f.kind==='deselect').length;
  const recoveries=cases.filter(f=>f.kind==='exchange'&&f.recoveryOf!==null).length;
  for(const f of faults)assert.equal(cases[f.test]?.recoveryOf,f.test,'missing immediate recovery');
  assert.equal(recoveries,faults.length,'unexpected recovery');
  return {cases,exchanges:cases.length-faults.length,faults:faults.length,
    stalls:faults.length-earlyDeselects,earlyDeselects,recoveries,cycles:trace.length,
    traceHash:createHash('sha256').update(csv).digest('hex'),trace};
}

function compare(a,b){
  assert.equal(b.trace.length,a.trace.length,'different trace lengths');
  for(let i=0;i<a.trace.length;i++){
    for(const key of fields){
      assert.equal(b.trace[i][key],a.trace[i][key],
        'pin mismatch at cycle '+i+', test '+a.trace[i].test+', '+key+
        ' expected '+a.trace[i][key]+' got '+b.trace[i][key]);
    }
  }
  assert.deepEqual(b.cases,a.cases,'different controller results');
  return true;
}

module.exports={replay,compare};
