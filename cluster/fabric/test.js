'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {root,copy,run} = require('./tools');
const {profile,generate} = require('./profile');
const {plan} = require('./plan');
const {load} = require('../run');
const base = path.join(root,'out/fabric');
const modules = ['ev_core.v','tt_um_easyverify.v','launch.sv','path.sv','island.sv',
  'elastic.sv','join.sv','skew.sv','forest.sv'];
function exercise(name,depth,op,rows,logGroups,batches,extra,model={},modes=[0]) {
  const cwd = path.join(base,name);
  const report = generate(cwd,depth,op,model,rows);
  const write = (file,lines) => fs.writeFileSync(path.join(cwd,file),lines.join('\n')+'\n');
  copy(cwd,...modules,'forest_tb.sv');

  const groups = 2**logGroups;
  const votes = [], answers = [];
  const leaves = 2**depth, mask = 2**leaves-1;
  for (let b=0; b<batches; ++b) {
    let answer = 0n;
    for (let r=0; r<rows; ++r) {
      const i=b*rows+r;
      // Exhaust eight-bit inputs in a permuted order. For more groups
      // deliberately include an absent group as well as mixed cases.
      const input = (i*109+71) & (2**(groups*leaves)-1);
      votes.push(input.toString(16));
      let pass = true;
      for (let g=0; g<groups; g++) {
        const part = input >> (g*leaves) & mask;
        const bit = op==='or' ? !!part : op==='xor' ? !!((part&1)^(part>>1)) :
          op==='lut-b' ? !(part&1) || !!(part&2) : assert.fail('missing independent oracle');
        pass &&= bit;
      }
      if (pass) answer |= 1n << BigInt(r);
    }
    answers.push(answer.toString(16));
  }
  write('votes.hex',votes);
  write('answers.hex',answers);
  const cost=plan(load(cwd,depth,op),model,
    {rows,logGroups,extra,slowestNs:6+4*(groups-1),sinkNs:10,rowWait:4});
  const params = {LOG_GROUPS:logGroups,EXTRA:extra,BATCHES:batches,PERIOD:report.period,
    LIMIT:name==='late-peer'?10:name==='faults'?0:cost.skewLimit};
  const args = ['-g2012','-s','forest_tb','-o','forest.vvp',
    ...Object.entries(params).map(([k,v])=>'-Pforest_tb.'+k+'='+v), ...modules,'forest_tb.sv'];
  run(cwd,'iverilog',...args);
  for (const mode of modes) {
    if (mode===1) {
      // Add four actual registers to the left upward channel, below the
      // certified configuration boundary, without changing the firmware.
      run(cwd,'iverilog','-DEV_LATE', ...args);
    }
    const result = run(cwd,'vvp','forest.vvp','+mode='+mode);
    const pass = result.split(/\r?\n/).find(line=>line.startsWith('PASS '));
    assert.ok(pass,result);
    console.log(pass);
  }
  if (name==='default') {
    // Run Yosys on the original hierarchy including all chip wrappers.
    write('check.ys',[
      'read_verilog -sv '+modules.join(' '),
      'hierarchy -check -top ev_forest','proc','opt','memory_collect','check -assert','stat'
    ]);
    run(cwd,'yosys','-Q','-q','-l','design.log','-s','check.ys');
    console.log('PASS forest RTL hierarchy and structural checks');
  }
}

function negative() {
  const dir=path.join(base,'rejected');
  generate(dir,2,'or',{},8);
  const binary=load(dir,2,'or');
  const config={rows:64,logGroups:18,extra:2,slowestNs:10,sinkNs:10};
  const cost=plan(binary,{},config);
  assert.deepEqual([cost.leaves,cost.wrappers,cost.localCases,cost.linkContracts,
    cost.batchCycles,cost.firstNs,cost.nextNs,cost.skewLimit],
    [1048576,1835008,16,4,2834,39580,28400,3958]);
  assert.throws(()=>plan(binary,{}, {...config,extra:4}),/link outside/);
  assert.throws(()=>plan(binary,{}, {...config,slowestNs:0}),/clock/);
  const leaf=path.join(dir,'h0.bin');
  const bytes=fs.readFileSync(leaf);
  bytes[0]--;
  fs.writeFileSync(leaf,bytes);
  assert.throws(()=>profile(dir,2,'or',{},8),/period|read/);
  assert.throws(()=>profile(dir,2,'or',{},0),/burst/);
  assert.throws(()=>profile(dir,31,'or',{},8),/32 bits/);
  console.log('PASS changed image, invalid row count and oversized RTL rejected');
}
negative();
exercise('default',2,'or',64,1,4,2);
exercise('unbatched',2,'or',1,1,8,2);
exercise('levels',2,'or',8,2,32,0);
exercise('single',1,'xor',1,1,9,0);
exercise('direction',1,'lut-b',16,1,2,1);
exercise('faults',2,'or',8,1,2,0,{},[2,3,4,5,6,1]);
exercise('late-peer',2,'or',8,1,2,0,{},[7]);
exercise('retimed',2,'or',8,1,32,4,{maxDelay:7});
