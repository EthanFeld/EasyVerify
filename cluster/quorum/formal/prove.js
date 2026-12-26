'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {run,work}=require('../../fabric/tools');
const {simulate}=require('../../../lib/sim');
const {compile}=require('../program');
const {prove}=require('../proof');

// Execute the words clock by clock. The link proof confines reads to their
// guarded windows, so each relevant pin can hold its message for this table.
// An entry packs the downward data above the upward vote (absent at root).
function table(words,role,period) {
  const root=role==='root', leaf=role==='leaf';
  const size=role==='coordinator' ? 16 : role==='relay' ? 8 : 4;
  return Array.from({length:size},(_,i)=>{
    const pins=leaf ? i&1 : root ? i*2 : i;
    const s=simulate(words,leaf ? i>>1 : 0,()=>pins,period);
    assert(!s.fault && s.cycles===period);
    function driven(mask) {
      const t=s.oe.indexOf(mask);
      assert(t>=0,'missing drive');
      const value=s.value[t]&mask;
      for (let j=t;j<s.cycles;++j) if (s.oe[j]===mask) assert.equal(s.value[j]&mask,value);
      return value;
    }
    const up=root ? 0 : driven(1);
    const down=leaf ? s.rx.at(-1) : driven(role==='coordinator' ? 14 : 6)>>1;
    return root ? down : 2*down+up;
  });
}

function lookup(name,entries,width) {
  const bits=Math.log2(entries.length);
  return [
    'function automatic ['+(width-1)+':0] '+name+'(input ['+(bits-1)+':0] i);',
    '    case (i)',
    ...entries.map((v,i)=>'        '+i+': '+name+'='+v+';'),
    '    endcase',
    'endfunction',''
  ].join('\n');
}

const program=compile(40);
const {images}=program;
const {levels,period,localCases}=prove(program);
const tables={};
for (const {height,role,table:contract} of levels) {
  const values=table(images[height],role,period);
  assert.deepEqual(values,contract.map(({up,down})=>up===null ? down : 2*down+up));
  if (tables[role]) assert.deepEqual(tables[role],values);
  else tables[role]=values;
}
console.log('PASS matching simulator and binary checker on '+images.length+' images, '+localCases+' inputs');

const base=work('quorum-formal');
function solve(name,root,queries) {
  const dir=path.join(base,name);
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(__dirname,'induction.sv'),path.join(dir,'induction.sv'));
  fs.writeFileSync(path.join(dir,'tables.vh'),[
    lookup('leaf',tables.leaf,2), lookup('coordinator',tables.coordinator,4),
    lookup('relay',tables.relay,3), lookup('decide',root,2)
  ].join('\n'));
  fs.writeFileSync(path.join(dir,'prove.ys'),[
    'read_verilog -sv induction.sv','prep -top induction -flatten','memory_map',
    'opt -full','check -assert',...queries,''
  ].join('\n'));
  run(dir,'yosys','-Q','-q','-l','proof.log','-s','prove.ys');
}
const sample=' -set va 3 -set vb 6 -set lost 2 -show va,vb,lost,left_rx,right_rx,after_left,after_right';
solve('sound',tables.root,[
  ...['base','merge','root','overlap','cutoff'].map(p=>'sat -verify -prove '+p+'_ok 1 -show-ports'),
  'sat -verify -prove split 0',
  'sat -falsify -prove commit_then_abort 0'+sample+' -dump_vcd cutoff.vcd'
]);
console.log('PASS shard base, merge, root, pair intersection and remote cutoff');
console.log('PASS two-shard witness, votes 011 / 110 then 011 / 100, both pairs then no grants');

// Flip one data bit on the root's "yes" path. Keep timing and direction.
const damaged=structuredClone(program);
const words=damaged.images.at(-1);
const pc=words.findIndex(w=>(w>>>30)===0 && (w>>>22&15)===6 && (w>>>26&15)===6);
assert(pc>=0);
words[pc]^=1<<28;
assert.throws(()=>prove(damaged),/wrong grant/);
solve('damaged',table(words,'root',period),[
  'sat -falsify -prove root_ok 1 -show-ports',
  'sat -verify -prove half_suppressed 1 -show-ports',
  'sat -falsify -prove split 0'+sample+' -dump_vcd split.vcd'
]);
console.log('PASS one-bit root mutation at PC '+pc+' breaks the root proof, suppresses all right-side grants');
