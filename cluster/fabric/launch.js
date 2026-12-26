'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {work,copy,run}=require('./tools');
const cwd=work('launch');
const mode = process.argv[2];
if (mode && !['--sim','--formal'].includes(mode)) throw Error('expected --sim or --formal');
copy(cwd,'launch.sv');
if (mode !== '--formal') {
  copy(cwd,'launch_tb.sv');
  for (const [period, rows] of [[17,1], [19,3], [1,64], [65536,1]]) {
    run(cwd,'iverilog', '-g2012', '-s', 'launch_tb', '-o', 'test.vvp',
      '-Plaunch_tb.PERIOD='+period, '-Plaunch_tb.ROWS='+rows, 'launch.sv', 'launch_tb.sv');
    const output = run(cwd,'vvp', 'test.vvp');
    const pass = output.split(/\r?\n/).find(s => s.startsWith('PASS launch'));
    if (!pass) throw Error(output);
    console.log(pass);
  }
}
if (mode !== '--sim') {
  copy(cwd,'launch_formal.sv');
  const depth = 32;
  const sat = 'sat -seq '+depth+' -set rst_n 1 -set-at 1 rst_n 0';
  const reach = sat+' -prove-skip '+(depth-1);
  const script = [
    'read_verilog -formal -sv launch.sv launch_formal.sv',
    'prep -top ev_launch_formal -flatten',
    'opt -full',
    'check -assert',
    // Reset at the first edge only. Induction allows any subsequent reset,
    // start, status or violation history. The witness runs hold reset off.
    'sat -seq 1 -set-at 1 rst_n 0 -tempinduct -maxsteps 24 -verify -prove ok 1 -show-ports',
    reach+' -falsify -prove twice 0 -show-ports -dump_vcd twice.vcd',
    reach+' -falsify -prove rejected_final 0 -show-ports -dump_vcd rejected.vcd'
  ];
  fs.writeFileSync(path.join(cwd, 'launch.ys'), script.join('\n')+'\n');
  run(cwd,'yosys', '-Q', '-q', '-l', 'launch.log', '-s', 'launch.ys');
  console.log('PASS launch temporal induction, '+depth+'-step replay and final-tick rejection witnesses');
}
