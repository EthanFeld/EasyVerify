'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const {work,copy,run} = require('../tools');
const {generate} = require('../profile');

const cwd = work('endtoend');
const read = name => fs.readFileSync(path.join(cwd,name),'utf8');
const write = (name,source) => fs.writeFileSync(path.join(cwd,name),source+'\n');
function yosys(name,commands) {
  write(name+'.ys',commands.join('\n'));
  run(cwd,'yosys','-Q','-q','-l',name+'.log','-s',name+'.ys');
}
const report=generate(cwd,1,'or',{},1);
assert.deepEqual([report.period,...report.levels.map(h=>h.words)],[17,4,16]);
copy(cwd,'ev_core.v','tt_um_easyverify.v','launch.sv','path.sv','island.sv',
    'elastic.sv','join.sv','skew.sv','forest.sv');
for (const file of ['contract.sv','forest_formal.sv','refinement.sv'])
  fs.copyFileSync(path.join(__dirname,file),path.join(cwd,file));

function local(name) {
  yosys(name,[
    'read_verilog -formal -D CHECK_REFINEMENT -sv ev_core.v tt_um_easyverify.v '+
      'launch.sv path.sv '+name+'.sv contract.sv refinement.sv',
    'prep -top refinement -flatten',
    'memory_map','opt -full','check -assert',
    'techmap','opt','dffunmap','aigmap','write_aiger -ascii -symbols '+name+'.aag'
  ]);
  return require('./island')(read(name+'.aag'));
}
const certificate=local('island');
console.log('PASS island and contract fixed point',certificate);

// Export passive handshake probes on the private proof copy. No changes
// to any logic or ports driving the design are needed.
const ports='output wire [SEQ-1:0] tag';
const instance='ev_elastic #';
const observed=read('forest.sv')
  .replace(ports,ports+', output wire [1:0] submitted, can_submit')
  .replace(instance,'assign submitted[g] = src_valid && src_ready;\n'+
    '        assign can_submit[g] = src_ready;\n        '+instance);
assert(observed.includes('assign submitted[g]') && observed.includes('submitted, can_submit'));
write('observed.sv',observed);
const design=[
  'read_verilog -formal -sv contract.sv elastic.sv join.sv skew.sv observed.sv forest_formal.sv',
  'prep -top forest_formal -flatten','clk2fflogic','opt -full','check -assert'
];
function pdr(name,j) {
  yosys(name,[...design.map(line=>line.replace('join.sv',j)),
    'delete -output forest_formal/w:wrapped','opt_clean -purge',
    'techmap','opt','aigmap','write_aiger -zinit '+name+'.aig'
  ]);
  const header=read(name+'.aig').split('\n',1)[0];
  assert.equal(header.split(' ')[4],'1');
  const result=run(cwd,'yosys-abc','-s','-c','read_aiger '+name+'.aig; pdr -T 140');
  write(name+'.txt',result);
  return result;
}
assert.match(pdr('forest','join.sv'),/Property proved/i);
console.log('PASS forest PDR: arbitrary clocks, data, tags, capacity, stalls, delivery and ack bounds');

// Constrain clocks and launches for a reachability witness only.
const depth=90;
const rising=[];
for (let i=5;i<depth;i+=2) rising.push('-set-at '+i+' levels 7');
const pause=[];
for (let i=1;i<=24;i++) pause.push('-set-at '+i+' ready 0');
yosys('cover',[...design,
  ['sat -seq '+depth,'-set levels 0',...rising,'-set in_valid 3','-set ready 1',...pause,
    '-prove-skip '+(depth-1),'-falsify -prove wrapped 0 -show-ports -dump_vcd rollover.vcd'].join(' ')
]);
console.log('PASS stall, resume and 3-to-0 rollover reached in the relaxed forest');

write('broken.sv',read('join.sv').replace('a_data & b_data','a_data | b_data'));
assert.match(pdr('wrong-join','broken.sv'),/asserted in frame/i);
console.log('PASS rejected OR in place of the AND join');
write('miswired.sv',read('island.sv').replace('held[k-LEAVES]','held[0]'));
assert.throws(()=>local('miswired'),
  /slot 45 tag 0 pair 2 (match_contract|results) expected 1 observed 0/);
console.log('PASS rejected duplicated first vote on the real island');

// The abstract VCD may run faster than the actual implementation. Also
// exercise the exact six-chip profile without any proof instrumentation.
copy(cwd,'forest_tb.sv');
const cases=Array.from({length:16},(_,i)=>i);
write('votes.hex',cases.map(v=>v.toString(16)).join('\n'));
write('answers.hex',cases.map(v=>Number((v&3)!==0 && (v&12)!==0)).join('\n'));
run(cwd,'iverilog','-g2012','-s','forest_tb','-o','forest.vvp','-Pforest_tb.EXTRA=2',
  '-Pforest_tb.BATCHES=16','-Pforest_tb.PERIOD=17','ev_core.v','tt_um_easyverify.v',
  'launch.sv','path.sv','island.sv','elastic.sv','join.sv','skew.sv','forest.sv','forest_tb.sv');
const result=run(cwd,'vvp','forest.vvp','+mode=0');
assert.match(result,/PASS 2 islands x 3 chips, 16 batches x 1 rows/);
console.log(result.split(/\r?\n/)[0]);
