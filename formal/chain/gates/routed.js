'use strict';
// Audit the unmodified, flattened OpenROAD netlist before cutting flops.
// Leave clock and constant drivers in the comparison so Liberty checks
// their actual functions too. Timing and analog effects are out of scope.
const assert=require('node:assert/strict');
const ff='sg13cmos5l_dfrbpq_1';

function drivers(mod){
  const map=new Map();
  for(const [name,c] of Object.entries(mod.cells)){
    for(const [pin,bits] of Object.entries(c.connections)){
      const dir=c.port_directions[pin];
      assert(dir==='input'||dir==='output','unsupported pin '+name+'.'+pin);
      if(dir!=='output')continue;
      for(const b of bits){
        assert(Number.isInteger(b)&&!map.has(b),'duplicate or invalid driver '+name);
        map.set(b,{c,name,pin});
      }
    }
  }
  return map;
}

function audit(mod){
  const source=drivers(mod),paths=[],buffers=new Set(),ties=new Set();
  const clock=mod.ports.clk.bits[0];
  assert(!source.has(clock),'clock driven internally');
  for(const [name,cell] of Object.entries(mod.cells)){
    if(cell.type!==ff){
      assert(!/^sg13cmos5l_(?:s?df|dl[hl]|s?lgcp)/.test(cell.type),'unsupported state '+name);
      continue;
    }
    const {CLK,RESET_B,D,Q}=cell.connections;
    assert.deepEqual(Object.keys(cell.connections).sort(),['CLK','D','Q','RESET_B']);
    assert([CLK,RESET_B,D,Q].every(a=>a.length===1),'missing register pin '+name);
    let b=CLK[0];
    const path=[],seen=new Set();
    while(b!==clock){
      assert(!seen.has(b),'cyclic clock path '+name);
      seen.add(b);
      const drv=source.get(b);
      assert(drv&&/^sg13cmos5l_buf_(1|2|4|8|16)$/.test(drv.c.type)&&
        drv.pin==='X'&&drv.c.connections.A?.length===1,'unexpected clock path '+name);
      path.push(drv.name);
      buffers.add(drv.name);
      b=drv.c.connections.A[0];
    }
    const reset=source.get(RESET_B[0]);
    assert(reset?.c.type==='sg13cmos5l_tiehi'&&reset.pin==='L_HI','unexpected reset driver '+name);
    ties.add(reset.name);
    paths.push({flop:name,clock:path.reverse(),reset:reset.name});
  }
  assert.equal(paths.length,6269,'frozen register count');
  assert.equal(ties.size,paths.length,'expected dedicated high ties');
  const depths=paths.map(r=>r.clock.length);
  return {paths,stats:{clockPins:paths.length,resetPins:paths.length,clockBuffers:buffers.size,
    minClockDepth:Math.min(...depths),maxClockDepth:Math.max(...depths),highTies:ties.size}};
}

// The twelve anonymous flops are read-address replicas. Their D cones
// reach PC[0..i] of one lane. Match this set to the corresponding named
// PC bit. The resulting conjecture is checked on *every* next-state bit.
function replicas(g,m,unmatched){
  assert.equal(unmatched.length,12,'frozen address replica count');
  const source=drivers(m.mod),copies=new Map();
  function footprint(q){
    const work=[m.regs.get(q).d],seen=new Set(),pcs=[];
    while(work.length){
      const b=work.pop();
      if(seen.has(b))continue;
      seen.add(b);
      if(m.regs.has(b)){
        for(const n of m.regs.get(b).names)if(/^lane_[ab]\.pc\[[0-5]\]$/.test(n))pcs.push(n);
        continue;
      }
      const gate=source.get(b)?.c;
      if(gate)for(const [pin,bits] of Object.entries(gate.connections))
        if(gate.port_directions[pin]==='input')work.push(...bits);
    }
    return pcs.sort().join(',');
  }
  const candidates=new Map();
  for(const [name,q] of m.named){
    if(!/^lane_[ab]\.pc\[[0-5]\]$/.test(name))continue;
    const pattern=footprint(q);
    assert(pattern&&!candidates.has(pattern)&&g.named.has(name),'ambiguous PC cone '+name);
    candidates.set(pattern,g.named.get(name));
  }
  assert.equal(candidates.size,12);
  for(const r of unmatched){
    const pattern=footprint(r.q);
    assert(candidates.has(pattern),'unmatched replica '+r.cell);
    copies.set(r.q,candidates.get(pattern));
    candidates.delete(pattern);
  }
  return copies;
}
module.exports={audit,replicas};
