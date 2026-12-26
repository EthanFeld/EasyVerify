'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {work,copy,run}=require('./tools');
const cwd=work('join');
copy(cwd,'join.sv','join_formal.sv');

for (const [width, seq] of [[8,8], [1,2]]) {
  const name = 'join-' + width + '-' + seq;
  const script = [
    'read_verilog -formal -sv join.sv join_formal.sv',
    'chparam -set WIDTH ' + width + ' -set SEQ ' + seq + ' ev_join_formal',
    'prep -top ev_join_formal -flatten',
    'opt -full',
    'check -assert',
    'sat -seq 1 -tempinduct -maxsteps 5 -verify -prove ok 1 -show-ports' +
      ' -dump_vcd ' + name + '-failure.vcd',
    // A single witness must reach every requested event in order.
    'sat -seq 7 -set rst_n 1 -set-at 1 rst_n 0 -set-at 3 resumed 1' +
      ' -set-at 4 mismatch 1 -set-at 5 sticky 1 -set-at 6 rst_n 0' +
      ' -prove-skip 6 -prove took 0 -falsify -show-ports -dump_vcd ' + name + '.vcd'
  ];
  fs.writeFileSync(path.join(cwd, name + '.ys'), script.join('\n') + '\n');
  run(cwd,'yosys', '-Q','-q','-l',name+'.log','-s',name+'.ys');
  console.log('PASS join WIDTH=' + width + ' SEQ=' + seq +
    ' induction and stall, mismatch, reset, recovery witness');
}
