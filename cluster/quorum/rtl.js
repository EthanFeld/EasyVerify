'use strict';
// Drive public host pins only. Score every replica RX byte against a flat
// oracle that knows the votes but never inspects code, traces or proofs.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {work,run,root} = require('../fabric/tools');
const {compile} = require('./program');
const cwd = work('quorum-rtl');
const full = process.argv.includes('--full');

function expected(votes, replicas) {
  let selected = 0;
  for (let group = 0; group < replicas; group += 3) {
    let count = 0;
    for (let i = group; i < group + 3 && count < 2; i++) {
      if ((votes >> i) & 1) {
        selected |= 1 << i;
        count++;
      }
    }
    if (count < 2) return 0;
  }
  return selected;
}

function test(depth) {
  const dir = path.join(cwd,'d'+depth);
  fs.mkdirSync(dir);
  const write = (file,lines) => fs.writeFileSync(path.join(dir,file),lines.join('\n')+'\n');
  const {images,period} = compile(depth);
  const groups = 2**depth, replicas = 3*groups;
  assert.equal(images.length,depth+2);
  write('images.hex',images.flatMap(image => {
    assert(image.length >= 1 && image.length <= 64);
    return [image.length,...image,...Array(64-image.length).fill(0)]
      .map(word => word.toString(16).padStart(8,'0'));
  }));
  run(dir,'iverilog','-g2012','-s','tb_quorum','-Ptb_quorum.DEPTH='+depth,
    '-Ptb_quorum.PERIOD='+period,'-o','sim.vvp',path.join(root,'src/ev_core.v'),
    path.join(root,'src/tt_um_easyverify.v'),path.join(__dirname,'tb_quorum.sv'));
  const rows = [];
  if (depth === 1 || full) {
    // Each burst of 64 exercises every combination on the first two shards.
    for (let mask = 0; mask < 2**replicas; mask++) rows.push(mask);
  } else {
    // Cover healthy and failed shards on each side of the two relays.
    const all = 2**replicas-1, sample = new Set();
    for (let base = 0; base < replicas; base += 3)
      for (let v = 0; v < 8; v++) sample.add(all ^ (v << base));
    for (let i = 0; sample.size < 64; i++) sample.add((0x36d * i + 17) & all);
    rows.push(...sample);
  }
  const batches = depth === 1 ? 6 : rows.length / 64;
  const inputs = depth === 1 ? Array(batches).fill(rows).flat() : rows;
  function execute(fault) {
    const count = fault ? 1 : batches;
    write('traffic'+fault+'.hex',inputs.slice(0,count*64).map(mask => mask.toString(16)));
    const log = run(dir,'vvp','sim.vvp','+batches='+count,'+fault='+fault);
    write('run'+fault+'.log',[log]);
    assert(log.includes('PASS transport '+(5*groups-1)+' chips '+count+' bursts'));
    const result = fs.readFileSync(path.join(dir,'rx'+fault+'.hex'),'utf8').trim().split(/\s+/);
    assert.equal(result.length,count*64);
    return result.map(hex => {
      assert.match(hex,/^[0-9a-f]+$/i);
      return parseInt(hex,16);
    });
  }
  const check = result => result.forEach((mask,r) =>
    assert.equal(mask,expected(inputs[r],replicas),'wrong authorization at row '+r));
  const result = execute(0);
  check(result);
  if (depth === 1 || full) assert.equal(result.filter(Boolean).length,(4**groups)*(depth === 1 ? batches : 1));
  console.log('PASS quorum RTL',5*groups-1,'chips,',batches,batches===1?'burst,':'bursts,',
    new Set(inputs).size,'distinct vote vectors,',result.length*replicas,'replica RX bytes');
  if (depth === 1) {
    const corrupted = execute(1);
    // The broken receive path should flip only that bit on every row.
    assert(corrupted.every((mask,r) => (mask ^ result[r]) === (1 << (replicas-1))));
    assert.throws(() => check(corrupted),/wrong authorization at row 0/);
    console.log('PASS rejected inverted last replica return, row 0');
  }
}

test(1);
test(2);
