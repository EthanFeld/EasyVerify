'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {root,work,run} = require('../../fabric/tools');
const {compile} = require('../program');
const {prove} = require('../proof');
const {hex} = require('../../../lib/isa');

const cwd = work('grant-formal');
const depth=6, count=2**depth;
const source = fs.readFileSync(path.join(root,'src/ev_core.v'),'utf8');
const marker='reg [31:0] mem [0:63];';
const port='output reg  [5:0]  pc';
const state='reg [3:0] remaining;';
assert(source.includes(marker) && source.includes(port) && source.includes(state));
function write(dir,name,body) {
  fs.writeFileSync(path.join(dir,name),body+'\n');
}
function copy(dir,...files) {
  for (const file of files) fs.copyFileSync(path.join(__dirname,file),path.join(dir,file));
}
function yosys(dir,commands) {
  write(dir,'prove.ys',commands.join('\n'));
  run(dir,'yosys','-Q','-q','-l','proof.log','-s','prove.ys');
}
function folder(name) {
  const dir=path.join(cwd,name);
  fs.mkdirSync(dir);
  return dir;
}
function roleCore(words) {
  assert(words.length>0 && words.length<=64);
  const init=Array.from({length:64},(_,i)=>"mem["+i+"] = 32'h"+hex(words[i]??0)+";");
  return source.replace(marker,marker+'\ninitial begin\n'+init.join('\n')+'\nend')
    .replace(port,port+', output wire probe_clear, output wire [7:0] probe_shift')
    .replace(state,state+'\nassign probe_clear = elapsed==0 && remaining==0;\nassign probe_shift = shift;');
}

function service() {
  const dir=folder('service');
  copy(dir,'service.sv','cell.sv');
  const trace=' -set requests -1 -set accept 1 -show phase,watch,misses,grants,requests';
  yosys(dir,[
    'read_verilog -sv cell.sv service.sv',
    'chparam -set D '+depth+' service',
    'prep -top service -flatten','opt -full','check -assert',
    'sat -tempinduct -seq 1 -maxsteps 4 -set freeze 0 -prove ok 1 -verify',
    'sat -seq '+(count+1)+' -prove-skip '+count+trace+' -set freeze 0 -set choose_watch '+(count-1)+
      ' -prove last_chance 0 -falsify -dump_vcd last_chance.vcd',
    'sat -seq '+(count+2)+' -prove-skip '+(count+1)+trace+' -set freeze 1 -set choose_watch 1'+
      ' -prove starved 0 -falsify -dump_vcd starved.vcd'
  ]);
  console.log('PASS '+count+' requesters, exact XOR ranking, exclusive grants and bounded service by induction');
  console.log('PASS tight '+count+'-slot trace and starvation with frozen priority');
}

function roles() {
  const program=compile(depth,'grant'), {images}=program;
  assert.equal(images.length,depth+1);
  // Match the SAT input assumptions to delivery windows checked on these
  // same machine words. Set P3 five edges ahead of the root on every row.
  const certificate=prove(program,{},count,{phaseOffset:-5});
  assert.equal(certificate.period,16*depth+1);
  assert.equal(certificate.cyclicServiceBoundRows,count);
  assert.deepEqual(certificate.model,{minDelay:3,maxDelay:5,skew:1,margin:0});
  const steps=16*depth+4;
  for (const [h,words] of images.entries()) {
    const {reads,phaseRead,up,down}=certificate.levels[h];
    const a=8*h, b=16*depth-a;
    assert.deepEqual(reads,[...(h?[a-2,a-1]:[]),...(h<depth?[b-1]:[])]);
    assert.equal(phaseRead,h?a-3:undefined);
    assert.deepEqual(up,h<depth?[a,a+6]:null);
    assert.deepEqual(down,h?[b,b+6]:null);
    const dir=folder('height-'+h);
    copy(dir,'cell.sv','role.sv');
    write(dir,'ev_core.v',roleCore(words));
    write(dir,'role.vh','localparam D='+depth+', H='+h+', WORDS='+words.length+';');
    yosys(dir,[
      'read_verilog -sv ev_core.v cell.sv role.sv',
      'prep -top role -flatten','memory_map','opt -full','check -assert',
      'sat -seq '+steps+' -prove-skip '+(steps-1)+' -verify -prove ok 1'
    ]);
    console.log('PASS height '+h+', '+words.length+' words, drive windows, retirement, RX and chain state');
  }
  write(cwd,'schedule.json',JSON.stringify({certificate,images:images.map(v=>v.map(hex))},null,2));
  console.log('PASS '+certificate.linksChecked+' child positions checked both ways, P3 offset '+certificate.phase.offset);
}

function tree(d) {
  const {images}=compile(d,'grant');
  const steps=18*d+4;
  const dir=folder('tree-'+d);
  copy(dir,'tree.sv');
  assert(source.includes('module ev_core ('));
  const init=Array.from({length:64},(_,i)=>
    'mem['+i+'] = '+images.map((words,h)=>'H=='+h+" ? 32'h"+hex(words[i]??0)+' : ').join('')+"32'b0;");
  write(dir,'ev_core.v',source.replace('module ev_core (','module ev_core #(parameter H=0) (')
    .replace(marker,marker+'\ninitial begin\n'+init.join('\n')+'\nend'));
  const sat='sat -seq '+steps+' -prove-skip '+(steps-1)+' -show requests,phase,actual,expected';
  yosys(dir,[
    'read_verilog -sv ev_core.v tree.sv',
    'chparam -set D '+d+' tree',
    'prep -top tree -flatten','memory_map','opt -full','check -assert',
    sat+' -set damaged 0 -verify -prove ok 1',
    sat+' -set damaged 1 -set requests -1 -set phase -1 -falsify -prove silent_wrong 0 -dump_vcd wrong.vcd'
  ]);
  console.log('PASS '+(2**(d+1)-1)+' connected cores, 3–5 clocks, +/-1 launch skew, silent priority error witness');
}

tree(1);
tree(2);
service();
roles();
