'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {root,work,run} = require('../../../cluster/fabric/tools');
const {step,loop,wait,branch,halt,hex} = require('../../../lib/isa');
const dir = process.env.EV_PROOF_PARENT ?
  fs.mkdtempSync(path.join(process.env.EV_PROOF_PARENT,'core-')) : work('translation-core');
const rtl = fs.readFileSync(path.join(root,'src/ev_core.v'),'utf8');
const save = (file,data)=>fs.writeFileSync(path.join(dir,file),data);
fs.copyFileSync(path.join(__dirname,'execute.vh'),path.join(dir,'execute.vh'));
fs.copyFileSync(path.join(__dirname,'refinement.sv'),path.join(dir,'refinement.sv'));
// Yosys memory_map names a mapped word mem[a]. Connect all 64 observed
// words directly, with no substitute instruction input or memory cut.
save('words.vh',Array.from({length:64},(_,a)=>
  '        .\\mem['+a+'] (ram['+(a*32)+' +: 32]),\n').join(''));

function check(name,source,queries) {
  save(name+'.v',source);
  save(name+'.ys',[
    'read_verilog '+name+'.v','proc','memory_map',
    'select -assert-count 64 ev_core/w:mem*',
    'expose ev_core/insn ev_core/elapsed ev_core/shift ev_core/remaining ev_core/w:mem*',
    'read_verilog -sv refinement.sv','prep -top refinement -flatten',
    'opt -full','check -assert',...queries
  ].join('\n')+'\n');
  run(dir,'yosys','-Q','-q','-l',name+'.log','-s',name+'.ys');
}

const fetch = 'sat -seq 1 -show-ports ';
const transition = 'sat -seq 2 -prove-skip 1 -show-ports ';
check('original',rtl,[
  fetch+'-verify -prove fetch_ok 1 -dump_vcd fetch_error.vcd',
  transition+'-verify -prove state_ok 1 -prove memory_ok 1 -dump_vcd transition_error.vcd'
]);
console.log('PASS core refinement, fetch/retire, 53 state bits and 2048 RAM bits');
// The SDK checks the theorem for each image. Run the witness and mutation
// campaigns separately in the full regression job.
if(process.argv.includes('--theorem'))return;

// Require concrete executions through the real loading port. These runs
// have no RAM preload. Sample 1 is reset, sample 2 is the first write.
function trace(name,events,terminal) {
  const n = events.length;
  const settings = ['-set rst_n 1','-set wr 0','-set start 0','-set chain 0','-set pins 0'];
  for (const [t,signals] of events.entries())
    for (const [port,value] of Object.entries(signals))
      settings.push('-set-at '+(t+1)+' '+port+' '+value);
  return 'sat -seq '+n+' -prove-skip '+(n-1)+' -falsify -prove '+terminal+
    ' 0 -show-ports -dump_vcd '+name+'.vcd '+settings.join(' ');
}
const write = (addr,word)=>({wr:1,wr_addr:addr,wr_data:"32'h"+hex(word)});
save('traces.ys',[
  'read_verilog original.v','proc','memory_map',
  'expose ev_core/insn ev_core/elapsed ev_core/shift ev_core/remaining',
  'prep -top ev_core','opt -full','check -assert',
  trace('chain',[
    {rst_n:0},
    write(0,loop(step(2,3,3,3,1,2),1,2)),
    write(1,wait(0,1,2)),
    write(2,branch(1,1,4)),
    {...write(4,halt),start:1,tx:64},
    {...write(0,halt),pc:0,pins:2},
    {elapsed:1,oe:3,shift:128,rx:1},
    {pc:0,remaining:1},
    {elapsed:1,oe:2,shift:1,rx:2},
    {pc:1,remaining:0},
    {pc:1,elapsed:1,pins:1},
    {pc:2,pins:2},
    {pc:4,retire:1,chain:1,tx:165},
    {pc:0,shift:165,rx:0,value:2,oe:2,remaining:0,elapsed:0}
  ],'running'),
  trace('timeout',[
    {rst_n:0},write(0,step(1,15,15)),
    {...write(1,wait(0,1,1)),start:1},
    {pc:0},{pc:1,oe:15,value:15},
    {pc:1,oe:0,value:0,done:1,running:0}
  ],'fault')
].join('\n')+'\n');
run(dir,'yosys','-Q','-q','-l','traces.log','-s','traces.ys');
console.log('PASS loader traces, repeat, final-tick WAIT match, branch, chained HALT and timeout');

// Corrupt only the isolated DUT. Each run must find a counterexample
// to the stated proof obligation. An elaboration error is not a pass.
const mutants = [
  ['alias-fetch','fetch_ok','insn = mem[pc]',"insn = mem[pc ^ 6'd1]"],
  ['active-write','memory_ok','rst_n && wr && !running','rst_n && wr'],
  ['reset-priority','state_ok','running <= rst_n && start','running <= start'],
  ['double-issue','state_ok',"if (elapsed == 16'd0)","if (elapsed <= 16'd1)"],
  ['short-loop','state_ok',"remaining == 4'd1","remaining == 4'd2"],
  ['miss-deadline','state_ok','if (match_pin)','if (match_pin && elapsed != insn[15:0])'],
  ['inverted-branch','state_ok','pc <= match_pin ?','pc <= !match_pin ?'],
  ['stale-chain','state_ok','shift <= tx;', 'shift <= shift;']
];
for (const [name,property,from,to] of mutants) {
  if (rtl.split(from).length!==2) throw Error('unexpected mutation site for '+name);
  const query = property==='fetch_ok' ? fetch : transition;
  check(name,rtl.replace(from,to),[
    query+'-falsify -prove '+property+' 1 -dump_vcd '+name+'.vcd'
  ]);
  console.log('PASS core mutation detected',name);
}
