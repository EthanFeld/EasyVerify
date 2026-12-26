'use strict';
// Exercise actual Tiny Tapeout ports. The bench computes its own reductions
// from TX bytes and knows neither the compiler's evaluator nor the proof.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {compile} = require('./program');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'out/cluster-rtl');
fs.mkdirSync(out, {recursive: true});
const cwd = fs.mkdtempSync(path.join(out, 'run-'));
function run(tool, args) {
  return execFileSync(tool, args, {cwd, encoding:'utf8', windowsHide:true, timeout:120000});
}

// Each block holds a word count followed by at most 64 little-endian words.
function image(words) {
  assert(words.length >= 1 && words.length <= 64);
  const block = Array(65).fill(0);
  block[0] = words.length;
  words.forEach((word,i) => {
    assert(Number.isInteger(word) && word >= 0 && word <= 0xffffffff);
    block[i+1] = word;
  });
  return block.map(x => x.toString(16).padStart(8,'0'));
}

const readyOnly = process.argv.includes('--ready');
for (const depth of readyOnly ? [3] : [1,2,3]) {
  const executable = 'tree' + depth + '.vvp';
  run('iverilog', ['-g2012','-s','cluster_tb','-Pcluster_tb.DEPTH=' + depth,
    '-o',executable,path.join(root,'src/ev_core.v'),path.join(root,'src/tt_um_easyverify.v'),
    path.join(__dirname,'cluster_tb.sv')]);
  const ops = ['xor','and','or'];
  if (depth === 3) ops.push('ready');
  for (const [code,op] of ops.entries()) {
    if (readyOnly && op !== 'ready') continue;
    const {images} = compile(depth, op);
    assert.equal(images.length, depth+1);
    fs.writeFileSync(path.join(cwd,'images.hex'), images.flatMap(image).join('\n')+'\n');
    const rows = [0,1,16,64][depth];
    // Offset classes 1 and 2 reverse which side starts a clock earlier.
    // Exercise minimum and maximum propagation delay for every program.
    const log = run('vvp',[executable, '+op='+code, '+rows='+rows]);
    assert.match(log, /PASS cluster/);
    console.log(op,log.split(/\r?\n/).find(s => s.startsWith('PASS cluster')));
  }
}
