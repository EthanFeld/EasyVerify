'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {sha256}=require('../chain/gates/fetch');

// Derive the displayed events from the captured public wires. Only the
// last two columns of the slot table infer internal timing.
function extract(csv,report){
  const {rtl,netlist}=report;
  assert.equal(sha256(csv),rtl.hash);
  if(netlist)assert.equal(netlist.traceHash,rtl.hash);
  const rows=csv.trimEnd().split('\n');
  assert.equal(rows.length,rtl.cycles+1);
  return rtl.cases.map(f=>{
    const slots=[];
    let previous=0,high=false;
    for(let t=f.start+4;t<=f.terminal;t++){
      const [cycle,id,,bus,status,,oe]=rows[t+1].split(',').map(Number);
      assert(cycle===t&&id===f.id);
      if((oe&2)&&!(previous&2))slots.push({fall:t});
      const e=slots.at(-1);
      if(e){
        if((previous&2)&&!(oe&2))e.release=t;
        if(!high&&(bus&2)){e.rise=t;e.sda=bus&1;}
      }
      if(t===f.terminal)assert.equal(status,f.fault?0x70:0x50);
      previous=oe;
      high=!!(bus&2);
    }
    const rx=Number(rows[f.terminal+2].split(',')[4]);
    assert.equal(rx,f.rx);
    const {stretch,...frame}=f;
    for(const [i,s] of slots.entries()){
      assert(Number.isInteger(s.release));
      if(s.rise!==undefined)assert.equal(s.rise-s.release,stretch[i]);
      else assert.equal(i,f.cut);
    }
    return {...frame,slots};
  });
}
function write(dir,report){
  const csv=fs.readFileSync(path.join(dir,'rtl/trace.csv'),'utf8').replace(/\r\n/g,'\n');
  const cases=extract(csv,report);
  const template=fs.readFileSync(path.join(__dirname,'template.html'),'utf8');
  const data={cycles:report.rtl.cycles,hash:report.rtl.hash,kind:report.netlist?.kind||'rtl',cases};
  fs.writeFileSync(path.join(dir,'index.html'),template.replace('%%DATA%%',JSON.stringify(data)));
}
module.exports={extract,write};
