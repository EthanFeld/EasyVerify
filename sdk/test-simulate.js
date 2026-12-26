'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {simulate,vcd}=require('./simulate');
const {step,branch,loop,wait,halt}=require('../lib/isa');
const {simulate:reference}=require('../lib/sim');

function expand(result,visit) {
  let i=0;
  for (let t=0;t<result.cycles;t++) {
    if (result.trace[i+1]?.tick===t) i++;
    visit(result.trace[i],t);
  }
}

// Exercise mixed shifts, open drain, WAIT inside a repeat and branching.
const words=[step(3,1,7,1,1,2),wait(1,1,7),loop(step(2,2,0,3,1,4),3,4),
  branch(3,1,5),step(2,7,0,2,1,1),step(3,2,1,0,1,3),halt];
let faults=0;
for (let b=0;b<256;b++) {
  const pins=t=>b%8===0 ? 0 : ((t*3+b)^(b>>2))&15;
  const ref=reference(words,b,pins);
  const inputs=Array.from({length:ref.cycles},(_,i)=>[i,pins(i)]);
  const run=simulate({images:[words],tx:[[b]],inputs,limit:ref.cycles});
  const [lane]=run.lanes;
  assert.equal(run.cycles,ref.cycles);
  assert.equal(lane.fault,ref.fault);
  assert.equal(lane.issued,ref.issued);
  assert.equal(run.trace.at(-1).lanes[0].tx,ref.txFinal);
  assert.deepEqual(lane.rx,ref.fault ? [] : [ref.rx.at(-1)]);
  expand(run,(e,t)=>{
    assert.deepEqual([e.oe,e.value,e.pins,e.lanes[0].rx],
      [ref.oe[t],ref.value[t],ref.pins[t],ref.rx[t]]);
  });
  faults+=Number(ref.fault);
}
assert(faults>0 && faults<256);
console.log('PASS differential traces against single-engine interpreter for all 256 TX values');

// HALT holds the drive across independent row boundaries. A fresh RX byte
// starts on each chained row. The first WAIT may succeed on the last tick.
const hold=simulate({images:[[wait(1,1,2),step(1,0,1,1,0,2),halt]],tx:[[1,0]],
  inputs:[[1,2],[3,0],[5,2]]});
assert.equal(hold.cycles,8);
assert.deepEqual(hold.lanes[0].rx,[1,1]);
assert.deepEqual(hold.trace.map(e=>[e.tick,e.value,e.oe,e.lanes[0].row,e.lanes[0].rx]),
  [[0,0,0,0,0],[1,0,0,0,0],[2,1,1,0,1],[3,1,1,0,1],[4,1,1,1,0],[5,1,1,1,0],[6,0,1,1,1],[7,0,1,1,1]]);
const fallback=simulate({images:[[step(3,0,1),step(1,0,0,0,0,2),step(2,0,0),step(1,0,0,0,0,2),halt]],
  tx:[[0]],inputs:[[0,2]],links:[{from:0,to:1,delay:3}]});
assert.deepEqual(fallback.lanes[0].rx,[1]);
const loopback=[step(3,0,1,2),loop(step(1,0,1,2,1,2),2,8),halt];
const payload=Array.from({length:64},(_,i)=>255-i);
const burst=simulate({images:[[wait(0,1,2),step(1,2,2,0,0,1),halt],loopback],tx:[payload,payload],
  inputs:[[0,1],[6,0]],links:[{from:2,to:3,delay:3}]});
assert.deepEqual(burst.lanes[0],{cycles:8,rx:[1,1],fault:true,pc:0,row:2,issued:7});
assert.deepEqual(burst.lanes[1].rx,payload);
assert.equal(burst.cycles,64*33);
assert.equal(burst.trace.at(-1).oe,4);
console.log('PASS inclusive WAIT, retained drives, delayed high-Z fallback and independent 64-row fault handling');

const uart=['tx','rx'].map(name=>{
  const stem='uart-'+name+'-115200';
  const src=fs.readFileSync(path.join(__dirname,'../protocols/serial',stem+'.ev'),'utf8');
  const image=require('../ev').compact(src).words;
  const bin=fs.readFileSync(path.join(__dirname,'../protocols/images',stem+'.bin'));
  assert.deepEqual(image,Array.from({length:bin.length/4},(_,i)=>bin.readUInt32LE(4*i)));
  return image;
});
const a=[...Buffer.from('EasyVerify\x00\xff','latin1')], b=a.map(()=>0);
const setup={images:uart,tx:[a,b],inputs:[[0,8]],links:[{from:0,to:3,delay:3}]};
const connected=simulate(setup), disconnected=simulate({...setup,links:[]});
assert.deepEqual(connected.lanes[0].rx,b);
const reverse=n=>parseInt(n.toString(2).padStart(8,'0').split('').reverse().join(''),2);
assert.deepEqual(connected.lanes[1].rx.map(reverse),a);
assert.equal(connected.cycles,68784);
assert.equal(connected.lanes[1].cycles,68527);
assert.deepEqual(disconnected.lanes[0],connected.lanes[0]);
assert.deepEqual(disconnected.lanes[1],{rx:[],fault:true,cycles:65537,pc:1,row:0,issued:2});
const dump=vcd(connected,60000000);
assert(dump.includes('$scope module B $end') && dump.includes('bzzz1 D'));
assert(dump.endsWith('#1146400000\n'));
assert.throws(()=>vcd(connected,0),/clockHz/);
const quiet=simulate({...setup,trace:false});
assert.deepEqual(quiet.lanes,connected.lanes);
assert.deepEqual(quiet.trace,[]);
assert.throws(()=>vcd(quiet,60000000),/complete/);
console.log('PASS paired UART loopback, missing wire and VCD timing at 60 MHz');

const simple={images:[[step(1,1,1),halt]],tx:[[1]]};
for (const [patch,pattern] of [
  [{images:[[halt,0]]},/halt/i],
  [{images:[[branch(0,1,3),halt]]},/branch/i],
  [{images:[[step(1,0,4),halt],[halt]],tx:[[0],[0]]},/P0\/P1/],
  [{images:[[halt],[halt]],tx:[[0],[0,1]]},/equal/],
  [{tx:[[256]]},/TX byte/],
  [{inputs:[[1,3],[0,1]]},/increasing/],
  [{inputs:[[0,16]]},/4-bit/],
  [{links:[{from:0,to:1,delay:0}]},/delay/],
  [{links:[{from:0,to:1,delay:3},{from:3,to:1,delay:3}]},/multiple/],
  [{links:[{from:2,to:0,delay:3}]},/contention/],
  [{limit:1},/lane A row 0 pc 1/],
  [{images:[[branch(0,0,0),halt]],limit:100},/limit 100/]
]) assert.throws(()=>simulate({...simple,...patch}),pattern);
const churn=simulate({images:[[step(1,1,1),branch(0,0,0),halt]],tx:[[0]],inputs:[[100000,1]]});
assert(churn.traceTruncated && churn.trace.length===100000);
assert.equal(churn.cycles,100003);
assert.throws(()=>vcd(churn,60000000),/complete/);
console.log('PASS invalid inputs, runaway branches, contention and explicit trace truncation');

if (process.argv.includes('--rtl')) compareRTL();

// Drive the public wrapper command port. Compare actual drive, OE and
// status after every execution edge, then inspect the committed RX bytes.
function compareRTL() {
  const {work,run,root}=require('../cluster/fabric/tools');
  const cwd=work('sdk-simulation');
  const commands=[];
  function command(op,byte) { commands.push('cmd('+op+','+byte+');'); }
  for (const [i,words] of uart.entries()) {
    command(0,i ? 0xa5 : 0);
    for (const w of words) for (let j=0;j<4;j++) command(1,(w>>>(j*8))&255);
  }
  command(0,0xb0);
  for (let i=0;i<a.length;i++) {command(1,a[i]);command(1,b[i]);}
  const expected=[];
  for (const [mode,result] of [connected,disconnected].entries()) {
    expand(result,e=>{
      const done=e.lanes.every(s=>s.done), fault=e.lanes.some(s=>s.fault);
      const status=(done ? 0x50 : 0x90)|(fault ? 0x20 : 0);
      expected.push(((status<<8)|(e.oe<<4)|e.value).toString(16));
    });
    commands.push('execute('+mode+','+result.cycles+');');
    for (const [i,l] of result.lanes.entries()) {
      commands.push('read_rx('+i+',128,'+(l.rx.length+(l.fault?128:0))+');');
      for (const [j,val] of l.rx.entries()) commands.push('read_rx('+i+','+j+','+val+');');
    }
  }
  fs.writeFileSync(path.join(cwd,'expected.hex'),expected.join('\n')+'\n');
  fs.writeFileSync(path.join(cwd,'tb.sv'),`
module tb;
    reg clk=0, rst_n=0, req=0, status=1, cut=0;
    reg [1:0] op=0;
    reg [7:0] data=0;
    wire [7:0] uo,out,oe;
    wire pin3=cut || !oe[0] ? 1'b1 : out[0];
    tt_um_easyverify chip(.clk(clk),.ena(1'b1),.rst_n(rst_n),.ui_in(data),.uo_out(uo),
      .uio_in({req,op,status,pin3,3'b000}),.uio_out(out),.uio_oe(oe));
    reg [15:0] expected[0:${expected.length-1}];
    integer t=0;
    always #5 clk=~clk;
    task cmd(input [1:0] c,input [7:0] d);
      begin
        op=c; data=d; status=1; @(negedge clk);
        req=1; repeat(3) @(negedge clk);
        if(uo[3:2]!==2'b01) $fatal(1,"loader error");
        req=0; repeat(3) @(negedge clk);
      end
    endtask
    task execute(input broken,input integer n);
      begin
        cut=broken; op=2; status=1; data=0; @(negedge clk);
        req=1; repeat(3) @(negedge clk);
        if(uo!==8'h94) $fatal(1,"launch failed");
        req=0;
        repeat(n) begin
          @(negedge clk);
          if({uo&8'hfb,oe[3:0],out[3:0]}!==expected[t])
            $fatal(1,"simulator mismatch at clock %0d",t);
          t=t+1;
        end
      end
    endtask
    task read_rx(input lane,input [7:0] addr,answer);
      begin
        status=0; op=lane; data=addr; repeat(3) @(negedge clk);
        if(uo!==answer) $fatal(1,"read mismatch at %0d/%0d",lane,addr);
      end
    endtask
    initial begin
      $readmemh("expected.hex",expected);
      repeat(4) @(negedge clk); rst_n=1; @(negedge clk);
      ${commands.join('\n      ')}
      $display("PASS SDK and RTL agree for %0d clocks and all RX bytes",t);
      $finish;
    end
endmodule
`);
  run(cwd,'iverilog','-g2012','-s','tb','-o','tb.vvp',path.join(root,'src/ev_core.v'),
    path.join(root,'src/tt_um_easyverify.v'),'tb.sv');
  const line=run(cwd,'vvp','tb.vvp').split(/\r?\n/)[0];
  assert.equal(line,'PASS SDK and RTL agree for '+expected.length+' clocks and all RX bytes');
  console.log(line);
}
