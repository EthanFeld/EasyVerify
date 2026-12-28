'use strict';
// Exercise the actual extracted clock/reset wiring. These are separate
// negative controls, never inputs to the unmodified equivalence proof.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {audit}=require('./routed');
const {frozenBytes}=require('./index');
const {sha256}=require('./fetch');
const top='tt_um_easyverify';
function test(dir){
  const read=name=>fs.readFileSync(path.join(dir,name));
  const netlist=read('netlist.v');
  assert(netlist.equals(frozenBytes()),'netlist differs from the verified archive');
  assert.equal(sha256(read('sg13cmos5l_stdcell_typ_1p20V_25C.lib')),
    require('./fetch').hashes['lib/sg13cmos5l_stdcell_typ_1p20V_25C.lib']);
  const raw=JSON.parse(read('raw.json')).modules[top];
  const {paths,stats}=audit(raw);
  assert.deepEqual(paths,JSON.parse(read('paths.json')));
  assert.deepEqual(stats,{clockPins:6269,resetPins:6269,clockBuffers:933,
    minClockDepth:5,maxClockDepth:5,highTies:6269});
  const {rows,missing}=JSON.parse(read('registers.json'));
  assert.deepEqual(rows.map(row=>row.mapped),paths.map(p=>p.flop));
  assert.equal(missing.length,132);
  assert.equal(rows.filter(r=>r.replica!==null).length,12);
  console.log('PASS  Archived netlist matches the proof input. Verified all 6,269 paths and register identities.');
  const first=paths[0],leaf=raw.cells[first.clock.at(-1)];
  function reject(obj,k,value,re){
    const saved=obj[k];
    obj[k]=value;
    try{assert.throws(()=>audit(raw),re);}
    finally{obj[k]=saved;}
  }
  reject(leaf.connections,'A',raw.ports.ena.bits,/unexpected clock path/);
  reject(leaf.connections,'A',leaf.connections.X,/cyclic clock path/);
  reject(raw.cells[first.reset],'type','sg13cmos5l_tielo',/unexpected reset driver/);
  reject(raw.cells[first.flop].connections,'RESET_B',raw.ports.rst_n.bits,/unexpected reset driver/);
  assert.deepEqual(audit(raw).stats,stats);
  console.log('PASS  Detected a clock fed by enable, a clock loop, a low reset tie and a dynamic asynchronous reset.');
}
if(require.main===module){
  assert.equal(process.argv.length,3,'Pass one routed run gates directory');
  test(process.argv[2]);
}
module.exports={test};
