'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {work,copy,run}=require('./tools');
const root=work('path');
for (const extra of [0,2,4]) {
  const cwd = path.join(root, String(extra));
  fs.mkdirSync(cwd);
  copy(cwd,'path.sv','path_formal.sv');
  const delay = 3+extra;
  const reach = 'sat -set-at 1 active 0 -seq '+(delay+2)+' -prove-skip '+(delay+1);
  const script = [
    'read_verilog -formal -sv path.sv path_formal.sv',
    'chparam -set EXTRA '+extra+' ev_path_formal',
    'prep -top ev_path_formal -flatten',
    'opt -full',
    'check -assert',
    'sat -seq 1 -set-at 1 active 0 -tempinduct -maxsteps 16 -verify -prove ok 1 -show-ports',
    ...['delivered','adjacent','wrapped','interrupted'].map(flag =>
      reach+' -falsify -prove '+flag+' 0 -show-ports -dump_vcd '+flag+'.vcd')
  ];
  fs.writeFileSync(path.join(cwd, 'path.ys'), script.join('\n')+'\n');
  run(cwd,'yosys', '-Q','-q','-l','path.log','-s','path.ys');
  console.log('PASS path temporal induction, '+delay+' clocks, four witnesses');
}
