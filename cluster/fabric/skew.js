'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {work,copy,run} = require('./tools');
const cwd = work('skew');
copy(cwd,'skew.sv','skew_formal.sv');

for (const limit of [0,1,3]) {
  const name = 'skew-'+limit;
  // An extra SAT step exposes the registered result of the last input.
  function witness(label, inputs, expected) {
    const steps = inputs.map((v,i) => '-set-at '+(i+2)+' seen '+v);
    const depth = inputs.length+2;
    return ['sat -seq '+depth, '-set rst_n 1 -set-at 1 rst_n 0', ...steps,
      '-prove-skip '+(depth-1), '-prove timeout '+(1-expected), '-falsify',
      '-show-ports -dump_vcd '+name+'-'+label+'.vcd'].join(' ');
  }
  const script = [
    'read_verilog -formal -sv skew.sv skew_formal.sv',
    'chparam -set LIMIT '+limit+' ev_skew_formal',
    'prep -top ev_skew_formal -flatten',
    'opt -full',
    'check -assert',
    'sat -seq 1 -set-at 1 rst_n 0 -tempinduct -maxsteps 12 -verify -prove ok 1 -show-ports'
  ];
  if (!limit) {
    script.push('select -assert-none t:*dff*',
      witness('disabled', [0,1,3,3,3,3,3,3,3,7], 0));
  } else {
    const partial = Array(limit).fill(1);
    const full = Array(limit+2).fill(7);
    script.push(
      witness('boundary', [0,0,0,0,...partial,...full], 0),
      witness('late', [...partial,3,7,7], 1),
      witness('withdrawn', [1,...Array(limit).fill(0)], 1)
    );
  }
  fs.writeFileSync(path.join(cwd,name+'.ys'), script.join('\n')+'\n');
  run(cwd,'yosys','-Q','-q','-l',name+'.log','-s',name+'.ys');
  console.log('PASS skew LIMIT='+limit+' temporal induction and '+
    (limit?'boundary, late, withdrawal witnesses':'disabled witness'));
}
