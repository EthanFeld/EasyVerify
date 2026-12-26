'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'out/tang20k');
const reference = process.argv[2] === '--reference';
const tag = reference ? undefined : process.argv[2];
if (tag !== undefined && !/^[a-zA-Z0-9_-]+$/.test(tag)) throw Error('Invalid build tag');
fs.mkdirSync(output, {recursive: true});
const cwd = tag ? path.join(output, tag) : fs.mkdtempSync(path.join(output, 'sim-'));
if (tag) fs.mkdirSync(cwd); // Never reuse an old build directory.

// Generate the same 494 loader commands and test the two-chip sequencer.
function run(exe, args) {
  process.stdout.write(execFileSync(exe, args, {cwd, windowsHide: true, timeout: 120000}));
}
run(process.execPath, [path.join(root, 'fpga/build.js')]);
const rtl = ['src/ev_core.v', 'src/tt_um_easyverify.v', 'fpga/probe.v',
             'fpga/tang20k/board.v', 'fpga/tang20k/monitor.v'];
for (const f of [...rtl, 'out/ulx3s/setup.hex', 'fpga/tang20k/verify.v',
                 'fpga/tang20k/pll.v', 'fpga/tang20k/board.cst',
                 'fpga/tang20k/clock.sdc', 'fpga/tang20k/build.tcl']) {
  fs.copyFileSync(path.join(root, f), path.join(cwd, path.basename(f)));
}
// Pin the archived experiment in CI. Other tags can still test modified designs.
if (reference) {
  const {createHash} = require('node:crypto');
  const assert = require('node:assert/strict');
  for (const [file, hash] of Object.entries(require('./run.json').inputsSha256)) {
    const bytes = fs.readFileSync(path.join(cwd, file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, file);
  }
  console.log('PASS measured build inputs including regenerated loader');
}
// verify.v supplies a behavioral PLL in place of the Gowin primitive.
run('iverilog', ['-g2012', '-s', 'verify', '-o', 'verify.vvp',
                 ...rtl.map(f => path.basename(f)), 'verify.v']);
run('vvp', ['verify.vvp']);
console.log('Tang Nano 20K files in', cwd);
