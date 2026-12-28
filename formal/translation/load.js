'use strict';
// Concrete wrapper checks for the exact byte buffers proved by the caller.
// One Icarus simulation loads the whole batch, without poking RAM or
// resetting the DUT between images. This checks the single-lane launch
// boundary of those images, not every possible host transaction.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {root,run}=require('../../cluster/fabric/tools');

module.exports=function load(dir,images) {
  assert(Array.isArray(images)&&images.length>0,'expected at least one image');
  const buffers=[],reference=[];
  function append(name,bytes) {
    assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=256&&bytes.length%4===0,
      'expected 1..64 binary words for '+name);
    const tx=(0xa5+73*buffers.length)&255;
    const words=Array.from({length:bytes.length/4},(_,i)=>
      bytes.readUInt32LE(i*4).toString(16).padStart(8,'0'));
    reference.push([words.length,tx.toString(16),...words].join(' '));
    buffers.push(bytes);
  }
  for (const {name,bytes} of images) append(name,bytes);
  const size=buffers.reduce((n,b)=>n+b.length,0);
  // STEP 2 3 3 followed by HALT. Flipping the low bit of its first
  // PUSH changes duration to one tick while preserving loader legality.
  append('control',Buffer.from('0100c00c000000c0','hex'));
  const write=(file,data)=>fs.writeFileSync(path.join(dir,file),data);
  write('load.bin',Buffer.concat(buffers));
  write('load.words',reference.join('\n')+'\n');
  run(dir,'iverilog','-g2012','-s','load','-o','load.vvp',
    path.join(root,'src/ev_core.v'),path.join(root,'src/tt_um_easyverify.v'),
    path.join(__dirname,'load.sv'));
  let log;
  try {
    log=run(dir,'vvp','load.vvp','+count='+images.length);
  } catch (err) {
    const text=String(err.stdout||'');
    write('load.log',text);
    const id=/image (\d+)/.exec(text);
    if (id) throw Error('load failed for '+(images[+id[1]]?.name??'control')+
      ' at index '+id[1]+'\n'+text.slice(-400),{cause:err});
    throw err;
  }
  write('load.log',log);
  const checked=Array.from(log.matchAll(/^LOADED (\d+) (\d+)\r?$/gm),m=>[+m[1],+m[2]]);
  assert.deepEqual(checked,images.map((image,i)=>[i,image.bytes.length/4]),'incomplete loader run');
  assert(/^DETECTED corrupted PUSH\r?$/m.test(log),'missing loader negative control');
  return {images:images.length,words:size/4,bytes:size,negative:true};
};
