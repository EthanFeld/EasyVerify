'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {work,copy,run}=require('./tools');
const cwd=work('elastic');
function simulate() {
  for (const [a,b] of [[3,5],[7,2],[5,5]]) {
    run(cwd,'iverilog','-g2012','-s','elastic_tb','-o','test.vvp',
      '-Pelastic_tb.SRC_HALF='+a,'-Pelastic_tb.DST_HALF='+b,
      'elastic.sv','elastic_tb.sv');
    const result=run(cwd,'vvp','test.vvp');
    const line=result.split(/\r?\n/).find(s=>s.startsWith('PASS elastic'));
    if (!line) throw Error(result);
    console.log(line);
  }
}
function formal() {
  const depth=26;
  // Both clocks rise during reset. After step 4 all clock interleavings
  // are symbolic, including coincident edges, idle cycles and stalls.
  const clocks=['src_clk','dst_clk'].flatMap(c=>[0,1,0,0].map(
    (v,i)=>'-set-at '+(i+1)+' '+c+' '+v));
  const sat=['sat -seq '+depth,'-set reset 0',
    '-set-at 1 reset 1 -set-at 2 reset 1 -set-at 3 reset 1',...clocks].join(' ');
  const script=[
    'read_verilog -formal -sv elastic.sv elastic_formal.sv',
    'prep -top ev_elastic_formal -flatten',
    'clk2fflogic',
    'opt -full',
    'check -assert',
    sat+' -prove-skip 3 -prove ok 1 -verify -show-ports -dump_vcd failure.vcd',
    sat+' -prove-skip '+(depth-1)+' -prove delivered_twice 0 -falsify -dump_vcd delivered.vcd',
    sat+' -prove-skip '+(depth-1)+' -prove rejected 0 -falsify -dump_vcd rejected.vcd'
  ];
  fs.writeFileSync(path.join(cwd,'elastic.ys'),script.join('\n')+'\n');
  run(cwd,'yosys','-Q','-q','-l','elastic.log','-s','elastic.ys');
  console.log('PASS elastic SAT, '+depth+' steps, reached two deliveries and fault in separate runs');
}
function induction(seq,mutant=false) {
  const name=mutant?'broken':'elastic-'+seq;
  let moduleFile='elastic.sv';
  if (mutant) {
    const src=fs.readFileSync(path.join(cwd,moduleFile),'utf8');
    moduleFile='broken.sv';
    fs.writeFileSync(path.join(cwd,moduleFile),src.replace('held_seq != expected',"1'b0"));
  }
  const script=[
    'read_verilog -formal -sv '+moduleFile+' elastic_formal.sv elastic_pdr.sv',
    'chparam -set SEQ '+seq+' elastic_pdr',
    'prep -top elastic_pdr -flatten','clk2fflogic','opt -full','check -assert',
    'techmap','opt','aigmap','write_aiger -zinit '+name+'.aig'
  ];
  fs.writeFileSync(path.join(cwd,name+'.ys'),script.join('\n')+'\n');
  run(cwd,'yosys','-Q','-q','-l',name+'.log','-s',name+'.ys');
  const output=run(cwd,'yosys-abc','-s','-c','read_aiger '+name+'.aig; pdr -T 140');
  fs.writeFileSync(path.join(cwd,name+'.txt'),output);
  if (!(mutant ? /asserted in frame/i : /Property proved/i).test(output)) throw Error(output);
  console.log(mutant?'PASS rejected mailbox missing the sequence check':
    'PASS elastic unbounded digital safety, 2 data bits, '+seq+' sequence bits');
}
const mode=process.argv[2];
if (mode && !['--formal','--sim','--wide'].includes(mode))
  throw Error('expected --formal, --sim or --wide');
copy(cwd,'elastic.sv','elastic_tb.sv','elastic_formal.sv','elastic_pdr.sv');
if (!mode || mode==='--sim') simulate();
if (!mode || mode==='--formal') {
  formal();
  induction(2);
  induction(2,true);
}
if (mode==='--wide') induction(8);
