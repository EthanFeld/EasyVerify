/* Run from the repository with node protocols/ethernet/formal/prove.js. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {build} = require('../program');
const {hex, halt} = require('../../../lib/isa');
const {root, work, run} = require('../../../cluster/fabric/tools');

const cwd = work('ethernet-formal');
const core = fs.readFileSync(path.join(root, 'src/ev_core.v'), 'utf8');
const port = 'output reg  [5:0]  pc';
const ram = 'reg [31:0] mem [0:63];';
if (!core.includes(port) || !core.includes(ram)) throw Error('unexpected ev_core layout');

// Retain the ASIC execution logic. In a scratch copy only, freeze the
// program image before reset and expose elapsed for the phase invariant.
function instrument(words) {
  const init = Array.from({length:64}, (_,pc) => 'mem['+pc+"]=32'h"+hex(words[pc]??halt)+';');
  return core.replace(port, port+', output wire [15:0] progress')
    .replace(ram, ram+'\nassign progress=elapsed;\ninitial begin\n'+init.join('\n')+'\nend');
}

// Each cover is a satisfiability query independent of the induction.
// SAT time 1 is reset, 2 is start and 3 is the first sample in IDLE.
function cover(name, end, predicate, pins, values) {
  const settings = ['-set pins 0'];
  pins.forEach((p,i)=>settings.push('-set-at '+(i+3)+' pins '+p));
  for (const [i,v] of Object.entries(values)) settings.push('-set-at '+i+' value '+v);
  return 'sat -seq '+end+' -prove-skip '+(end-1)+' -falsify -prove '+predicate+
    ' 0 -show-ports -dump_vcd '+name+'.vcd '+settings.join(' ');
}
const covers = {
  tx:[
    // Adjacent zero and one, followed by a return to idle. Also finish on a zero.
    cover('zero-one',31,'returned',[8,0,0,0,0,0,8,4],{6:1,9:2,12:2,15:1,29:1,30:0}),
    cover('zero',28,'returned',[8],{11:2,12:1,26:1,27:0})
  ],
  rx:[
    // Midpoint samples 5, 10, 17 decode 0, 1, 0. Observe registered
    // outputs at the start of the clock after the corresponding STEP.
    cover('early-late',22,'returned',[3,3,2,2,2,2,2,3,3,3,3,3,3,3,2,2,2],
      {7:8,8:0,12:12,13:0,19:8,20:0}),
    cover('missing',9,'parked',[2,2,2,2,2,2,2],{9:4}),
    cover('rearm',14,'returned',[2,2,2,2,2,2,2],{9:4,12:4,13:0})
  ],
  cdr:[
    // Decode 1,1,0 with 5- then 7-tick gaps in the independent source.
    'sat -seq 19 -set-at 7 value 12 -set-at 12 value 12 -set-at 19 value 8 '+
      '-prove-skip 18 -falsify -prove recovered 0 -show-ports -dump_vcd skew.vcd'
  ]
};

function check(role, words, mutate) {
  const dir = path.join(cwd, role+(mutate ? '-mutant' : ''));
  fs.mkdirSync(dir);
  const top = role+'_formal';
  const program = [...words];
  if (mutate) {
    // Change a zero-path output, or invert the latest edge test for a
    // rising edge. Demand a counterexample for each broken image.
    const [pc,bit] = {tx:[2,26], rx:[18,28], cdr:[4,27]}[role];
    program[pc] ^= 1 << bit;
  }
  fs.writeFileSync(path.join(dir,'ev_core.v'), instrument(program));
  fs.copyFileSync(path.join(__dirname,top+'.sv'), path.join(dir,top+'.sv'));
  const commands = [
    'read_verilog -sv ev_core.v '+top+'.sv',
    'prep -top '+top+' -flatten', 'memory_map', 'opt -full', 'check -assert'
  ];
  if (mutate) {
    commands.push('sat -seq 10 -falsify -prove ok 1 -show-ports -dump_vcd detected.vcd');
  } else {
    commands.push('sat -seq 1 -tempinduct -maxsteps 12 -verify -prove ok 1 -show-ports -dump_vcd failure.vcd',
      ...covers[role]);
  }
  fs.writeFileSync(path.join(dir,'proof.ys'), commands.join('\n')+'\n');
  run(dir,'yosys','-Q','-q','-l','proof.log','-s','proof.ys');
  console.log('PASS Ethernet',role,mutate ? 'corrupted program detected' :
    'temporal induction, witnesses = '+covers[role].length);
}

const {tx,rx} = build(cwd);
for (const [role,words] of Object.entries({tx,rx})) {
  const bin = fs.readFileSync(path.join(cwd,role+'.bin'));
  const lines = fs.readFileSync(path.join(cwd,role+'.hex'),'utf8').trim().split(/\s+/);
  assert.equal(bin.length,words.length*4);
  assert.deepEqual(words.map((_,i)=>bin.readUInt32LE(4*i)),words);
  assert.deepEqual(lines,words.map(hex));
}
for (const [role,words] of Object.entries({tx,rx,cdr:rx})) {
  check(role,words,false);
  check(role,words,true);
}
