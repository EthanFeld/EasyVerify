'use strict';
// Replay every machine image at the target depth on an actual TT wrapper.
// The testbench derives the contract from height and input mask alone.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {work,run,root} = require('../fabric/tools');
const {compile} = require('./program');
const cwd = work('quorum-roles');
const {images} = compile(40);
assert.equal(images.length,42);
const hex = images.flatMap(words => {
  assert(words.length >= 1 && words.length <= 64);
  return [words.length,...words,...Array(64-words.length).fill(0)]
    .map(word => word.toString(16).padStart(8,'0'));
});
fs.writeFileSync(path.join(cwd,'roles.hex'),hex.join('\n')+'\n');
run(cwd,'iverilog','-g2012','-s','tb_roles','-o','roles.vvp',
  path.join(root,'src/ev_core.v'),path.join(root,'src/tt_um_easyverify.v'),
  path.join(__dirname,'tb_roles.sv'));
const log = run(cwd,'vvp','roles.vvp');
fs.writeFileSync(path.join(cwd,'roles.log'),log);
assert.match(log,/PASS 42 images, 336 cases per pass, 672 RX bytes, 553728 active ticks/);
console.log(log.trim().split(/\r?\n/).find(line => line.startsWith('PASS ')));
