'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {exchange,inspect}=require('../../protocols/i2c/peer');
const {sha256}=require('../chain/gates/fetch');
const {scenarios}=require('./proof');

function vectors(){
  const frames=[];
  function frame(c,recoveryOf=null){
    const i=frames.length;
    const stretch=Array.from({length:19},(_,j)=>i===0?0:(i*7+j*11)%29);
    if(c.cut!==undefined)stretch[c.cut]=c.late?5998:7000;
    if(c.last)stretch[9]=5997;
    frames.push({...c,id:i+1,recoveryOf,mode:'read',khz:400,nack:Number(!!c.nack),
      address:i===0?0x40:8+(43*i)%112,response:i===0?0x96:(73*i+19)&255,stretch});
  }
  frame({name:'read'});
  for(const c of scenarios().filter(c=>c.name!=='read')){
    frame(c);
    frame({name:'read'},frames.length);
  }
  // Two otherwise ordinary reads at the synchronization deadline.
  frame({name:'read',last:true});
  frame({name:'read-timeout-9',cut:9,late:true});
  frame({name:'read'},frames.length);
  return frames;
}

// Build expected changes of controller ownership and peer drive, measured
// from the first executing tick. This depends only on the wire slots and
// the peer's delays. It never sees an instruction or simulator state.
function timeline(f){
  const mask=[],peer=[];
  const change=(t,who)=>{mask[t]=who;};
  const external=(t,who)=>{peer[t]=who;};
  change(0,0);
  external(0,f.busy||0);
  if(f.busy)return {mask,peer,end:f.busy===2?5999:6000,rx:0};
  change(102,1);
  let fall=162,sda=1,other=0,rx=0;
  for(const [i,event] of exchange(f).entries()){
    const release=fall+90,rise=release+f.stretch[i];
    change(fall,2|sda);
    sda=Number(event.owner==='controller'&&!event.bit);
    change(fall+20,2|sda);
    change(release,sda);
    other=Number(event.owner==='target'&&!event.bit);
    external(fall+24,other|(f.stretch[i]?2:0));
    external(rise,other);
    if(i===f.cut){
      change(release+6000,0);
      return {mask,peer,end:release+6000,rx};
    }
    if(event.edge==='stop'){
      change(rise+60,0);
      return {mask,peer,end:rise+160,rx};
    }
    if(i>=9&&i<17)rx=rx*2+event.bit;
    fall=rise+60+Number(i===8);
  }
  throw Error('incomplete wire schedule');
}

function check(csv,bytes,frames){
  const rows=csv.trimEnd().split('\n');
  assert.equal(rows[0],'cycle,test,ui_in,uio_in,uo_out,uio_out,uio_oe');
  let cycle=0,id=0,prior=0;
  function pin(host,control,lines,oe,status){
    const expected=[cycle,id,host,control*16+12+lines,status,0,oe].join(',');
    const row=rows[++cycle];
    if(row!==expected)throw Error('I2C pin mismatch at clock '+(cycle-1)+', case '+id+
      '\nexpected '+expected+'\nobserved '+row);
    return row;
  }
  for(let i=0;i<4;i++)pin(0,1,3,0,0);
  const ctl=(op,j)=>1+op*2+(j>=1&&j<4?8:0);
  const echo=j=>j>=3&&j<6?4:0;
  for(const [n,b] of [0,...bytes].entries()){
    const after=(n%4)|(n===bytes.length?0x10:0);
    for(let j=0;j<7;j++)pin(b,ctl(n?1:0,j),3,0,(j>=3?after:prior)|echo(j));
    prior=after;
  }
  const reports=[];
  for(const f of frames){
    id=f.id;
    const start=cycle,tx=2*f.address+1;
    for(let j=0;j<4;j++)pin(tx,ctl(2,j),3&~(f.busy||0),0,j===3?0x94:prior);
    const {mask,peer,end,rx}=timeline(f);
    const fault=f.name!=='read';
    const status=fault?0x70:0x50;
    let oe=0,pull=0;
    const wires=[],observed=[];
    for(let t=0;t<=end;t++){
      oe=mask[t]??oe;
      pull=peer[t]??pull;
      const row=pin(tx,5,3&~(pull|oe),oe,t===end?status:0x90|echo(t+4));
      const r=row.split(',');
      wires.push(Number(r[3])&15);
      observed.push(Number(r[6]));
    }
    for(let i=0;i<2;i++)pin(0,0,3,0,rx);
    for(let i=0;i<2;i++)pin(0,1,3,0,status);
    // Reuse the independent edge-level decoder on the actual pad log.
    // Its timeout profile requires a stuck-low wire. On the first late
    // edge the *physical* rise precedes the timeout but the core misses it.
    if(f.late){
      assert.deepEqual(wires.slice(-4).map(w=>w&2),[0,2,2,2]);
      assert.equal(rx,0);
    }else{
      inspect({wires,slots:exchange(f),trace:{cycles:wires.length,oe:observed,
        value:new Uint8Array(wires.length),rx:[rx],fault}}, {...f,timeoutSlot:f.cut});
    }
    reports.push({...f,start,terminal:cycle-5,rx,fault});
    prior=status;
  }
  assert.equal(rows.length,cycle+1,'unexpected trailing clocks');
  const faults=reports.filter(r=>r.fault);
  for(const r of faults)assert.equal(reports[r.id]?.recoveryOf,r.id,'missing immediate recovery');
  const recoveries=reports.filter(r=>!r.fault&&r.recoveryOf!==null).length;
  assert.equal(faults.length,recoveries);
  assert.deepEqual(new Set(reports.map(r=>r.name)),new Set(scenarios().map(s=>s.name)));
  return {cycles:cycle,transactions:reports.length,faults:faults.length,recoveries,
    hash:sha256(csv),cases:reports};
}

function tool(dir,name,args){
  const env={...process.env};
  let cmd=name;
  if(process.platform==='win32'){
    const key=Object.keys(env).find(k=>k.toLowerCase()==='path');
    const bin=env[key].split(';').find(p=>p&&['yosys','iverilog','vvp'].every(
      tool=>fs.existsSync(path.join(p,tool+'.exe'))));
    if(bin){
      env[key]=[bin,path.resolve(bin,'../lib'),env[key]].join(';');
      cmd=path.resolve(bin,name+'.exe');
    }
  }
  const timeout=name==='vvp'?3000000:300000;
  const r=spawnSync(cmd,args,{cwd:dir,env,windowsHide:true,encoding:'utf8',
    timeout,maxBuffer:16*1024*1024});
  const log=(r.stdout||'')+(r.stderr||'');
  fs.writeFileSync(path.join(dir,name+'.log'),log);
  if(r.error?.code==='ETIMEDOUT')
    throw Error(name+' timed out after '+(timeout/60000)+' minutes in '+dir,{cause:r.error});
  if(r.error)throw r.error;
  if(r.status!==0)throw Error(name+' failed. '+log.slice(-600));
}

function replay(dir,bytes,{files,defines=[]}){
  const frames=vectors();
  const inputs=frames.map(f=>[f.address*2+1,f.response,f.busy||0,Number(!!f.nack),...f.stretch].join(' '));
  fs.writeFileSync(path.join(dir,'bytes.txt'),[bytes.length,...bytes].join('\n')+'\n');
  fs.writeFileSync(path.join(dir,'cases.txt'),[frames.length,...inputs].join('\n')+'\n');
  tool(dir,'iverilog',['-g2012','-s','i2c_pins','-o','i2c.vvp',...defines.map(d=>'-D'+d),
    ...files,path.join(__dirname,'pins.sv')]);
  tool(dir,'vvp',['i2c.vvp']);
  const csv=fs.readFileSync(path.join(dir,'trace.csv'),'utf8').replace(/\r\n/g,'\n');
  return check(csv,bytes,frames);
}
module.exports={vectors,check,replay};
