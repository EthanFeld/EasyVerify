'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {root}=require('../../cluster/fabric/tools');
const {sha256}=require('../../formal/chain/gates/fetch');
const rtl=['ev_core.v','tt_um_easyverify.v'].map(f=>path.join(root,'src',f));

// Expand changes only as needed. Each sample is the state of the six
// observed fields after a rising edge, including the peer's physical drive.
function check(log,words,bytes,vectors,expectation){
  const changes=log.trimEnd().split('\n');
  const total=Number(changes.pop());
  let cycles=0,index=0,observed,next=-1,where='load';
  function sample(ui,control,status,oe=0,peer=0){
    if(index===0||cycles===next){
      const row=changes[index++]?.split(' ').map(Number);
      assert.equal(row?.[0],cycles,'invalid HDQ change log');
      observed=row.slice(1);
      next=index<changes.length?parseInt(changes[index],10):total;
      assert(next>cycles&&next<=total,'invalid HDQ change interval');
    }
    const spare=((cycles>>5)^(cycles>>8))&7;
    const pins=(control<<4)|(spare<<1)|Number(!(oe||peer));
    const expected=[ui,pins,status,0,oe,peer];
    if(cycles>=total||observed.length!==6||expected.some((x,i)=>x!==observed[i]))
      throw Error('HDQ mismatch at '+where+', clock '+cycles+
        ' [ui_in, uio_in, uo_out, uio_out, uio_oe, peer]\nexpected '+expected+'\nobserved '+observed);
    cycles++;
  }

  for(let i=0;i<4;i++)sample(0,1,0);
  let prior=0,furthest=0;
  // CLEAR, then little-endian PUSH. READY may also appear at an interior
  // HALT if every branch loaded so far already has a destination.
  for(const [n,b] of [0,...bytes].entries()){
    const word=words[(n>>2)-1];
    if(n&&!(n&3)&&(word>>>30)===2)furthest=Math.max(furthest,word&63);
    const ready=!(n&3)&&(n>>2)>furthest&&(word>>>30)===3;
    const after=(n&3)|(ready?0x10:0);
    for(let j=0;j<7;j++){
      const control=(n?3:1)|(j>=1&&j<4?8:0);
      sample(b,control,(j<3?prior:after)|(j>=3&&j<6?4:0));
    }
    prior=after;
  }
  assert.equal(prior,0x10,'image not ready');
  let faults=0,recoveries=0;
  for(const v of vectors){
    const {tx,rx,end,fault,host,peer}=expectation(v);
    where=v.name+' RUN';
    sample(tx,5,prior);
    sample(tx,13,prior);
    sample(tx,13,prior);
    sample(tx,13,0x94);
    const status=fault?0x70:0x50;
    for(let t=0;t<=end;t++){
      where=v.name+' tick '+t;
      sample(tx,5,t===end?status:(t<2?0x94:0x90),host(t),peer(t));
    }
    where=v.name+' result';
    for(let j=0;j<2;j++)sample(0,0,rx);
    for(let j=0;j<2;j++)sample(0,1,status);
    if(fault)faults++;
    else if(prior===0x70)recoveries++;
    prior=status;
  }
  assert.equal(cycles,total,'unexpected clock count');
  assert.equal(index,changes.length,'trailing pin changes');
  return {cycles,transactions:vectors.length,faults,recoveries,hash:sha256(log)};
}

function tool(dir,name,args){
  // Keep Icarus and its runtime from the same installation on Windows.
  const env={...process.env};
  let exe=name;
  if(process.platform==='win32'){
    const key=Object.keys(env).find(k=>k.toLowerCase()==='path');
    const bin=env[key].split(';').find(p=>p&&['yosys','iverilog','vvp'].every(
      tool=>fs.existsSync(path.join(p,tool+'.exe'))));
    if(bin){
      env[key]=[bin,path.resolve(bin,'../lib'),env[key]].join(';');
      exe=path.resolve(bin,name+'.exe');
    }
  }
  const r=spawnSync(exe,args,{cwd:dir,env,windowsHide:true,encoding:'utf8',
    timeout:name==='vvp'?3000000:300000,maxBuffer:16*1024*1024});
  const log=(r.stdout||'')+(r.stderr||'');
  fs.writeFileSync(path.join(dir,name+'.log'),log);
  if(r.error)throw r.error;
  if(r.status!==0)throw Error(name+' failed. '+log.slice(-600));
}

function replay(dir,words,vectors,expectation,{files=rtl,defines=[]}={}){
  assert(words.length>0&&words.length<=64&&vectors.length>0);
  const bytes=Buffer.alloc(4*words.length);
  words.forEach((word,i)=>bytes.writeUInt32LE(word,i*4));
  // Send only the address and physical pulse parameters to the fixture.
  // No expected completion, response, drive schedule or status goes to HDL.
  const inputs=vectors.map(v=>[v.address,...v.gaps.flatMap((g,i)=>[g,v.widths[i]])].join(' '));
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'bytes.txt'),[bytes.length,...bytes].join('\n')+'\n');
  fs.writeFileSync(path.join(dir,'cases.txt'),[inputs.length,...inputs].join('\n')+'\n');
  tool(dir,'iverilog',['-g2012','-s','hdq_pins','-o','hdq.vvp',...defines.map(d=>'-D'+d),
    ...files,path.join(__dirname,'tb.sv')]);
  tool(dir,'vvp',['hdq.vvp']);
  const log=fs.readFileSync(path.join(dir,'pins.txt'),'utf8').replace(/\r\n/g,'\n');
  return check(log,words,bytes,vectors,expectation);
}
module.exports={replay};
