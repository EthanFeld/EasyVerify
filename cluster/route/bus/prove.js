'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {work,copy,run}=require('../../fabric/tools');
const {hex}=require('../../../lib/isa');
const {programs}=require('./programs');
const {hardened}=require('./majority');

function check(mode) {
  const filtered=mode==='majority', receiver=mode==='receive';
  const cwd=work(mode+'-bus-proof');
  const {tx,a,data,flags}=filtered?hardened():programs(true);
  const [first,second]=receiver?[data,flags]:[a[3],tx];
  assert.deepEqual([first.length,second.length],receiver?[12,4]:[4,filtered?22:16]);
  const write=(file,source)=>fs.writeFileSync(path.join(cwd,file),source+'\n');
  copy(cwd,'ev_core.v');
  const core=fs.readFileSync(path.join(cwd,'ev_core.v'),'utf8');
  const ports='output reg  [5:0]  pc', store='reg [31:0] mem [0:63];';
  assert(core.includes(ports) && core.includes(store) && core.includes('module ev_core ('));
  const init=Array.from({length:64},(_,i)=>
    'mem['+i+"]=B ? 32'h"+hex(second[i]??0)+" : 32'h"+hex(first[i]??0)+';');
  // Only memory initialization, parameters and two passive probes on a copy.
  write('ev_core.v',core.replace('module ev_core (','module ev_core #(parameter B=0) (')
    .replace(ports,ports+', output wire [15:0] elapsed_out, output wire [7:0] shift_out')
    .replace(store,store+'\nassign elapsed_out=elapsed; assign shift_out=shift;\ninitial begin\n'+
      init.join('\n')+'\nend'));
  const bench=receiver?'receive':'paired';
  fs.copyFileSync(path.join(__dirname,bench+'.sv'),path.join(cwd,bench+'.sv'));
  write('proof.ys',[
    'read_verilog -sv ev_core.v '+bench+'.sv',
    receiver ? '' : 'chparam -set HARDENED '+Number(filtered)+' paired_formal',
    'prep -top '+bench+'_formal -flatten',
    'memory_map','opt -full','check -assert',
    'sat -seq 1 -tempinduct -maxsteps 4 '+(receiver?'':'-set invert 0 ')+
      '-verify -prove ok 1 -show-ports -dump_vcd failure.vcd',
    receiver ? '' : 'sat -seq 36 -set invert 1 -set grant 0 -prove-skip 35 -falsify -prove intrusion 0 -show-ports -dump_vcd intrusion.vcd',
    filtered ? 'sat -seq 36 -set invert 0 -set grant 0 -set-at 34 grant 1 -prove-skip 35 -falsify -prove filtered 0 -show-ports -dump_vcd filtered.vcd' : ''
  ].join('\n'));
  run(cwd,'yosys','-Q','-q','-l','proof.log','-s','proof.ys');
  if(receiver) return console.log('PASS receiver induction, arbitrary samples, data, flags and stop-fault isolation');
  console.log('PASS',filtered?'majority':'one-sample','leaf induction, arbitrary grants and payloads, chained UART ownership and inverted grant witness');
}
check('paired');
check('majority');
check('receive');
