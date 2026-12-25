'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {compact, emit} = require('../../ev');

const args = process.argv.slice(2);
if (args.length !== 0 && args.length !== 2)
  throw Error('Usage: node protocols/burst/test.js [tt_um_easyverify.v /path/to/libs.ref]');
const [netlist, libs] = args;
const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'ev-streams-'));
const src = path.join(__dirname,'../../src');
const sources = netlist ? [
  '-DGL_TEST','-DFUNCTIONAL','-DSIM',
  path.resolve(libs,'sg13cmos5l_io/verilog/sg13cmos5l_io.v'),
  path.resolve(libs,'sg13cmos5l_stdcell/verilog/sg13cmos5l_udp.v'),
  path.resolve(libs,'sg13cmos5l_stdcell/verilog/sg13cmos5l_stdcell.v'),
  path.resolve(netlist)
] : [path.join(src,'ev_core.v'),path.join(src,'tt_um_easyverify.v')];

function firmware(name) {
  const source = fs.readFileSync(path.join(__dirname,name+'.ev'),'utf8');
  const {words} = compact(source);
  emit(path.join(cwd,name),words);
  return words.length;
}
function run(exe, argv) {
  try {
    return execFileSync(exe,argv,{cwd,encoding:'utf8',timeout:netlist ? 1800000 : 120000,windowsHide:true});
  } catch (err) {
    throw Error(err.message+'\n'+String(err.stdout || '').slice(-1000));
  }
}
try {
  const a = firmware('rgbw'), b = firmware('uart-exchange');
  console.log('Firmware words: RGBW '+a+', UART '+b);
  run('iverilog',['-g2012','-s','tb_streams','-o','streams.vvp',
    '-Ptb_streams.A_WORDS='+a,'-Ptb_streams.B_WORDS='+b,
    ...sources,path.join(__dirname,'tb_streams.v')]);
  const log = run('vvp',['streams.vvp']);
  assert.match(log,/PASS 16 RGBW pixels/);
  console.log(log.trim());
} finally {
  fs.rmSync(cwd,{recursive:true,force:true});
}
