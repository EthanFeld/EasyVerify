'use strict';
// A class is a consecutive range of clients. A request for one turn every
// 2^k completed rows is a lower bound even under continuous contention.
const fs=require('node:fs');
const path=require('node:path');
const {prove}=require('./proof');
const {compile}=require('./program');
const {load}=require('../run');
const {emit}=require('../../ev');
const LIMIT=2**32;
const positive=n=>Number.isInteger(n) && n>=1 && n<=LIMIT;
const power=n=>positive(n) && Number.isInteger(Math.log2(n));
function check(cond,message) {if(!cond) throw Error(message);}

function ranges(depth,needs) {
  check(Number.isInteger(depth) && depth>=1 && depth<=32,'invalid calendar depth');
  check(Array.isArray(needs) && needs.length,'no service contracts');
  let start=0, used=0;
  const classes=needs.map(({count,every})=>{
    check(positive(count) && power(every),'positive count and power-of-two interval required');
    const first=start;
    start+=count;
    check(start<=2**depth,'clients exceed leaf capacity');
    // Reject overload before splitting. Arithmetic is exact for every
    // accepted sum since all terms are dyadic and at least 2^-32.
    used+=count/every;
    check(used<=1,'overloaded shared link');
    return {first,count,every};
  });
  return {classes,clients:start,used};
}

function allocate(depth,needs) {
  const {classes}=ranges(depth,needs);
  const pieces=[];
  for (const group of classes) {
    let {first,count,every}=group;
    while(count) {
      const size=2**Math.floor(Math.log2(count));
      pieces.push({first,count:size,stride:every/size});
      count-=size;
      first+=size;
    }
  }
  // Canonical prefix codes for classes of size count/every. Read the code
  // low bit first, making each reservation a congruence on the row number.
  pieces.sort((a,b)=>a.stride-b.stride || a.first-b.first);
  let used=0;
  for(const p of pieces){
    let code=used*p.stride;
    p.offset=0;
    for(let n=p.stride;n>1;n/=2) {
      p.offset=2*p.offset+code%2;
      code=Math.floor(code/2);
    }
    used+=1/p.stride;
  }
  return pieces;
}

// Replay supplied reservation blocks, independently of allocation order.
// For dyadic moduli, classes intersect iff the offsets agree modulo the
// smaller stride. Sorting bit-reversed intervals avoids a quadratic test.
function certify(depth,needs,blocks) {
  const {classes,clients,used}=ranges(depth,needs);
  check(Array.isArray(blocks) && blocks.length && blocks.length<=clients,'missing or excess blocks');
  let next=0, which=0, period=used<1 ? 2**depth : 1;
  const intervals=[];
  for(const {first,count,stride,offset} of [...blocks].sort((a,b)=>a.first-b.first)) {
    check(first===next && power(count) && power(stride) && Number.isInteger(offset) &&
      offset>=0 && offset<stride,'invalid block range or offset');
    const c=classes[which];
    check(c && first+count<=c.first+c.count && count*stride===c.every,
      'reservation does not match requested interval');
    // All infinite bit strings with this prefix form one half-open interval.
    const prefix=stride===1 ? 0 : parseInt(offset.toString(2)
       .padStart(Math.log2(stride),'0').split('').reverse().join(''),2);
    intervals.push([prefix/stride,(prefix+1)/stride]);
    period=Math.max(period,c.every);
    next+=count;
    if(next===c.first+c.count) which++;
  }
  check(next===clients && which===classes.length,'missing client');
  intervals.sort((a,b)=>a[0]-b[0]);
  for(let i=1;i<intervals.length;i++)
    check(intervals[i-1][1]<=intervals[i][0],'colliding reservations');
  return {depth,clients,used,period,classes,blocks:blocks.map(({first,count,stride,offset})=>
    ({first,count,stride,offset}))};
}

// Use the reservation when present. Idle capacity still elects a sender
// through the tree. It cannot reduce the guaranteed reservation rate.
function phase(calendar,row) {
  check(Number.isSafeInteger(row) && row>=0,'nonnegative integer row required');
  for(const {first,count,stride,offset} of calendar.blocks)
    if(row%stride===offset) return first+(Math.floor(row/stride)%count);
  return row%(2**calendar.depth);
}

function controller({depth,blocks}) {
  return [
    '`default_nettype none',
    '// Controller changes the registered row at the checked phase-update edge.',
    '// Commit advances once per scheduled row, including uncontended or idle rows.',
    'module ev_priority(input wire clk, rst_n, commit, output wire ['+(depth-1)+':0] phase,',
    '                   output reg [31:0] row);',
    '  always @(posedge clk) begin',
    "    if (!rst_n) row <= 0;",
    "    else if (commit) row <= row + 1'b1;",
    '  end',
    '  ev_decode decode(row,phase);',
    'endmodule',
    'module ev_decode(input wire [31:0] row, output reg ['+(depth-1)+':0] phase);',
    '  always @* begin',
    '    phase = row['+(depth-1)+':0];',
    ...blocks.map(({first,count,stride,offset})=>
      "    if ((row & 32'd"+(stride-1)+") == 32'd"+offset+")"+
      " phase = 32'd"+first+" + ((row >> "+Math.log2(stride)+") & 32'd"+(count-1)+");"),
    '  end',
    'endmodule',
    '`default_nettype wire',''
  ].join('\n');
}

function build(dir,depth,op,needs,model={},rows=64) {
  const tree=compile(depth,op,model);
  const calendar=op==='grant'?certify(depth,needs,allocate(depth,needs)):null;
  fs.mkdirSync(dir,{recursive:true});
  tree.images.forEach((words,h)=>{
    const stem=path.join(dir,'h'+h);
    fs.writeFileSync(stem+'.ev',tree.sources[h]);
    emit(stem,words);
  });
  if(calendar){
    fs.writeFileSync(path.join(dir,'blocks.json'),JSON.stringify(calendar.blocks,null,2)+'\n');
    fs.writeFileSync(path.join(dir,'priority.sv'),controller(calendar));
  }
  const report=replay(dir,depth,op,needs,model,rows);
  fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}

// The policy comes from the caller. Don't infer it from emitted files.
function replay(dir,depth,op,needs,model={},rows=64) {
  const result=prove(load(dir,depth,op),model,rows);
  if (op==='grant') {
    const blocks=JSON.parse(fs.readFileSync(path.join(dir,'blocks.json'),'utf8'));
    const calendar=certify(depth,needs,blocks);
    check(fs.readFileSync(path.join(dir,'priority.sv'),'utf8')===controller(calendar),
      'controller differs from checked reservations');
    // The cyclic bound in the generic proof applies only to simple rotation.
    delete result.cyclicServiceBoundRows;
    result.calendar=calendar;
  }
  return result;
}

const examples={
  sensors:{depth:2,needs:[{count:1,every:2},{count:1,every:4},{count:2,every:8}]},
  million:{depth:20,needs:[{count:131072,every:524288},{count:393216,every:1048576},
    {count:262144,every:1048576},{count:262144,every:2097152}]},
  prefix:{depth:20,op:'prefix'}
};
if(require.main===module){
  const [command='build',name='sensors',...extra]=process.argv.slice(2);
  if(!['build','check'].includes(command)|| !Object.hasOwn(examples,name) || extra.length)
    throw Error('use build|check sensors|million|prefix');
  const {depth,needs,op='grant'}=examples[name];
  const dir=path.resolve(__dirname,'../../out/route',name);
  const run=command==='build'?build:replay;
  const {levels,calendar,...summary}=run(dir,depth,op,needs);
  console.log('PASS binary and timing checks',dir,summary);
  if(calendar) console.log(calendar,'First eight priorities',
    Array.from({length:8},(_,r)=>phase(calendar,r)));
}
module.exports={allocate,certify,phase,controller,build,replay,examples};
