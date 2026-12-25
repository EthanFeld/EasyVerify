'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {compact} = require('../../ev');
const {hex} = require('../../lib/isa');
const {simulate} = require('../../lib/sim');
const {bridge} = require('./index');

const args = process.argv.slice(2);
if (args.length !== 0 && args.length !== 2)
  throw Error('Usage: node protocols/bridge/test.js [tt_um_easyverify.v /path/to/libs.ref]');
const [netlist, libs] = args;
const src = path.join(__dirname,'../../src');
const sources = netlist ? [
  '-DGL_TEST', '-DFUNCTIONAL', '-DSIM',
  path.resolve(libs,'sg13cmos5l_io/verilog/sg13cmos5l_io.v'),
  path.resolve(libs,'sg13cmos5l_stdcell/verilog/sg13cmos5l_udp.v'),
  path.resolve(libs,'sg13cmos5l_stdcell/verilog/sg13cmos5l_stdcell.v'),
  path.resolve(netlist)
] : [path.join(src,'ev_core.v'),path.join(src,'tt_um_easyverify.v')];
const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'ev-bridge-'));
function run(exe, argv) {
  try {
    return execFileSync(exe,argv,{cwd,encoding:'utf8',timeout:netlist ? 1800000 : 120000,windowsHide:true});
  } catch (err) {
    throw Error(err.message+'\n'+String(err.stdout || '').slice(-1000));
  }
}

// Exhaust the entire RX × TX domain for an ideal single frame at the
// synchronized boundary. The RTL bench separately exercises chaining,
// status, synchronized input delays and error behavior through the wrapper.
function sweep(images) {
  const start = 8, clocks = start + 573;
  function waveform(byte, delay) {
    const frame = Buffer.alloc(clocks,1);
    frame.fill(0,delay,delay+60);
    for (let bit=0; bit<8; bit++)
      frame.fill((byte >> bit)&1,delay+60*(bit+1),delay+60*(bit+2));
    return frame;
  }
  const enabled = Buffer.alloc(clocks,1);
  const responses = Array.from({length:256}, (_,b) => waveform(b,start+31));
  const expect = [(a,m) => a^0x20, (a,m) => a, (a,m) => a&m, (a,m) => a|m];
  for (let a=0; a<256; a++) {
    const input = waveform(a,start);
    const read = t => input[t]<<1;
    const reversed = parseInt(a.toString(2).padStart(8,'0').split('').reverse().join(''),2);
    for (let k=0; k<images.length; k++) {
      for (let mask=0; mask<256; mask++) {
        const x = simulate(images[k],mask,read,clocks);
        if (x.fault || x.cycles!==clocks || x.rx.at(-1)!==reversed ||
            !enabled.equals(x.oe) || !responses[expect[k](a,mask)].equals(x.value))
          throw Error('bridge simulation mismatch for image '+k+', input '+a+', mask '+mask);
      }
    }
  }
  console.log('PASS 262144 interpreter cases (4 images x 256 inputs x 256 masks)');
}
try {
  const images = [{invert:0x20}, {}, {combine:'and'}, {combine:'or'}]
    .map(opts => compact(bridge(opts)).words);
  const length = images[0].length;
  assert.ok(images.every(x => x.length === length && x.length <= 64));
  sweep(images);
  fs.writeFileSync(path.join(cwd,'images.hex'),images.flat().map(hex).join('\n')+'\n');
  console.log('UART bridge firmware words per lane: '+length);
  run('iverilog',['-g2012','-s','tb_bridge','-o','bridge.vvp',
    '-Ptb_bridge.WORDS='+length,...sources,path.join(__dirname,'tb_bridge.v')]);
  const log = run('vvp',['bridge.vvp']);
  assert.match(log,/PASS XOR/);
  assert.match(log,/PASS AND/);
  console.log(log.trim());
} finally {
  fs.rmSync(cwd,{recursive:true,force:true});
}
