'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {compact} = require('../../ev');
const {hex} = require('../../lib/isa');
const {spi} = require('../serial');

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-target-'));
function image(name, src) {
  const {words} = compact(src);
  assert.ok(words.length <= 64);
  fs.writeFileSync(path.join(cwd, name + '.hex'), words.map(hex).join('\n') + '\n');
  return words.length;
}
function run(tool, args) {
  return execFileSync(tool, args, {cwd, encoding:'utf8', timeout:120000, windowsHide:true});
}
try {
  const target = image('target', fs.readFileSync(path.join(__dirname, 'spi-target-mode0.ev'), 'utf8'));
  const src = path.join(__dirname, '../../src');
  for (const halfTicks of [15, 30]) {
    const controller = image('controller', spi({mode:0, halfTicks}));
    run('iverilog', ['-g2012', '-s', 'tb_target', '-o', 'target.vvp',
      '-Ptb_target.C_WORDS=' + controller, '-Ptb_target.T_WORDS=' + target,
      '-Ptb_target.HALF=' + halfTicks, path.join(src, 'ev_core.v'),
      path.join(src, 'tt_um_easyverify.v'), path.join(__dirname, 'tb_target.v')]);
    const log = run('vvp', ['target.vvp']);
    assert.match(log, /PASS SPI target/);
    console.log(log.trim());
  }
} finally {
  fs.rmSync(cwd, {force:true, recursive:true});
}
