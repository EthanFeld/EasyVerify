'use strict';
// Change one bit at a time in copies of the public capture. These tests
// exercise the checker, not a fault model for the running hardware.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {work}=require('../../fabric/tools');
const {tape}=require('../policy');
const {score}=require('./score');

function negative(run){
  const src=path.join(run,'base'),dir=work('market64-negative');
  for(const f of fs.readdirSync(src,{withFileTypes:true})){
    if(f.isFile() && /\.(hex|txt|ev|bin)$/.test(f.name))
      fs.copyFileSync(path.join(src,f.name),path.join(dir,f.name));
  }
  const clean=score(dir,tape);
  const {t,buyer,seller}=clean[33],bots=127,nodes=192,period=384;
  assert.notEqual(buyer,null);
  assert.notEqual(seller,null);
  function check(file,mutate,reason){
    const target=path.join(dir,file),original=fs.readFileSync(target);
    const bad=mutate(Buffer.from(original));
    fs.writeFileSync(target,bad);
    try{
      assert.throws(()=>score(dir,tape),e=>e.code==='ERR_ASSERTION' &&
        e.message.split('\n')[0]===reason);
      console.log('Rejected',file,reason);
    }finally{
      fs.writeFileSync(target,original);
    }
  }
  function bit(file,row,node,expected,mask,reason){
    check(file,data=>{
      // Two hex digits per node and one separator, with LF or CRLF.
      const stride=data.indexOf(10)+1;
      assert([nodes*3,nodes*3+1].includes(stride));
      const offset=row*stride+node*3;
      assert.equal(parseInt(data.toString('ascii',offset,offset+2),16),expected);
      assert.equal(data.write((expected^mask).toString(16).padStart(2,'0'),offset,'ascii'),2);
      return data;
    },reason);
  }
  function pad(round,node,clock,value,mask){
    bit('pins.txt',round*period+clock,node,value,mask,
      'round '+round+' node '+node+' clock '+clock+' got '+(value^mask)+' expected '+value);
  }
  // The last sell-side router drives P1 or P2 toward its winning leaf.
  const grant=2<<(seller&1);
  pad(t,95+(seller>>1),359,96+grant,grant);
  pad(t,bots+buyer,364,17,1);
  bit('rx.txt',t,bots+seller,2,1,'RX row '+t+' node '+(bots+seller));
  check('rows.hex',data=>{
    const rows=data.toString('ascii').split(/\r?\n/);
    const i=t*nodes+bots+buyer;
    rows[i]=(parseInt(rows[i],16)^1).toString(16);
    return rows.join(data.includes(13)?'\r\n':'\n');
  },'TX row '+t);
  // A stray drive enable on the idle bid root after all grants ended.
  pad(63,1,382,0,16);
  assert.deepEqual(score(dir,tape),clean);
  console.log('PASS five capture corruptions rejected at their exact locations');
}
if(require.main===module){
  if(process.argv.length!==3)throw Error('usage: node cluster/market/scale/negative.js <run-directory>');
  negative(path.resolve(process.argv[2]));
}
module.exports={negative};
