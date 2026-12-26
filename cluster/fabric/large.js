'use strict';
// One actual seven-wrapper island per group. The oracle indexes votes as
// BigInts, including the highest bit of group 15. No JavaScript 32-bit shifts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {work,copy,run} = require('./tools');
const {generate} = require('./profile');
const {load} = require('../run');
const {plan} = require('./plan');

const cwd = work('large');
const write = (file,content) => fs.writeFileSync(path.join(cwd,file),content+'\n');
const hex = (file,words) => write(file,words.map(w=>w.toString(16)).join('\n'));
const logGroups=4, groups=2**logGroups, rows=8, batches=6;
const mod = 1n << BigInt(4*groups);
const all = mod-1n;
const vectors = [];
const mask = g=>15n << BigInt(4*g);
const bit = (g,j)=>1n << BigInt(4*g+j);
const status = x=>Array.from({length:groups},(_,g)=>Boolean(x&mask(g)));
const nibblePattern = fn=>Array.from({length:groups},(_,g)=>fn(g)).reduce((a,b)=>a|b,0n);

// Each deletion should be independently decisive. Then give every group
// exactly one ready member and rotate through all four replica positions.
for (let i=0;i<groups;i++) {
  const x=all^mask(i);
  assert.deepEqual(status(x),Array.from({length:groups},(_,g)=>g!==i));
  vectors.push(x);
}
for (let i=0;i<groups;i++) {
  const x=nibblePattern(g=>bit(g,(g+i+Math.floor(g/4)*Math.floor(i/4))%4));
  assert(status(x).every(Boolean));
  vectors.push(x);
}
for (let g=0;g<groups;g++) {
  const patterns=vectors.slice(groups).map(x=>x&mask(g));
  for (let j=0;j<4;j++) assert.equal(patterns.filter(x=>x===bit(g,j)).length,4);
}
// Both extremes, two alternating absence patterns and mixed dense inputs.
vectors.push(0n, all, nibblePattern(g=>g%2?mask(g):0n), nibblePattern(g=>g%2?0n:mask(g)));
let word=0x72f4f75138cf492dn;
while (vectors.length<batches*rows) {
  word=(word*6364136223846793005n+1442695040888963407n)%mod;
  vectors.push(word);
}
assert.equal(vectors.length,batches*rows);
assert.equal(new Set(vectors).size,vectors.length);
const pack = predicate=>Array.from({length:batches},(_,b)=>
  vectors.slice(b*rows,(b+1)*rows).reduce((v,x,r)=>
    predicate(x)?v|(1n<<BigInt(r)):v,0n));
const local = Array.from({length:groups},(_,g)=>pack(x=>Boolean(x&mask(g))));
const decisions = pack(x=>status(x).every(Boolean));
hex('votes.hex',vectors);
hex('local.hex',local.flat());
hex('answers.hex',decisions);

generate(cwd,2,'or',{},rows);
const tree=load(cwd,2,'or');
const timing={rows,logGroups,extra:2,slowestNs:66,sinkNs:10,rowWait:4,sinkWait:3};
const estimate=plan(tree,{},timing);
const stall=Math.ceil(estimate.nextNs/timing.sinkNs)+10;
const first=plan(tree,{},{...timing,sinkWait:timing.sinkWait+stall});
const modules=['ev_core.v','tt_um_easyverify.v','launch.sv','path.sv','island.sv',
  'elastic.sv','join.sv','skew.sv','forest.sv','forest_tb.sv'];
copy(cwd,...modules);
write('large_tb.sv',`\`timescale 1ns/1ps
\`default_nettype none
module large_tb;
    localparam integer G=${groups}, R=${rows}, B=${batches};
    forest_tb #(.LOG_GROUPS(${logGroups}),.SEQ(2),.EXTRA(2),.BATCHES(B),
        .PERIOD(33),.LIMIT(${estimate.skewLimit})) b();
    reg [R-1:0] oracle[0:G*B-1];
    wire [G-1:0] complete;
    initial begin
        $readmemh("local.hex",oracle);
        // Drive only the testbench sink. Once a result arrives, withhold
        // ready for more than a second batch on the slowest local clock.
        force b.ready=0;
        wait (b.valid===1'b1);
        repeat (${stall}) @(posedge b.clk);
        #1; release b.ready;
    end
    for (genvar g=0;g<G;g=g+1) begin : watch
        integer submitted=0;
        reg held=0;
        wire v=b.dut.group[g].src_valid, ready=b.dut.group[g].src_ready;
        wire [R-1:0] value=b.dut.group[g].src_data;
        wire [1:0] tag=b.dut.group[g].src_tag;
        assign complete[g]=submitted==B;
        always @(posedge b.clocks[g]) if (b.rst_n) begin
            if (held && v!==1) $fatal(1,"group %d withdrew a blocked vector",g);
            if (v) begin
                if (submitted>=B || value!==oracle[g*B+submitted] || tag!==submitted[1:0])
                    $fatal(1,"group %d batch %d result %h tag %d",g,submitted,value,tag);
                if (ready) submitted=submitted+1;
            end
            held=v && !ready;
        end
    end

    integer previous=0, first_ns=0, longest_ns=0, blocked=0, count=0;
    always @(posedge b.clk) if (b.rst_n) begin
        if (b.valid && !b.ready) blocked=blocked+1;
        if (b.valid && b.ready) begin
            if (!count) begin
                first_ns=$time-100;
                if (first_ns>${first.firstNs}) $fatal(1,"first transfer %d ns",first_ns);
            end else begin
                if ($time-previous>longest_ns) longest_ns=$time-previous;
                if (longest_ns>${estimate.nextNs}) $fatal(1,"gap %d ns",longest_ns);
            end
            previous=$time;
            count=count+1;
            if (count==B) begin
                if ((&complete)!==1 || (&b.stalled)!==1 || blocked<${stall})
                    $fatal(1,"missing handoff or backpressure %h %h %d",complete,b.stalled,blocked);
                $display("PASS local words %d rows %d blocked %d first_ns %d longest_gap_ns %d",
                    G*B,G*B*R,blocked,first_ns,longest_ns);
            end
        end
    end
endmodule
\`default_nettype wire`);
run(cwd,'iverilog','-g2012','-s','large_tb','-o','large.vvp',...modules,'large_tb.sv');
const result=run(cwd,'vvp','large.vvp','+mode=0');
write('run.log',result);
assert.match(result,/PASS 16 islands x 7 chips, 6 batches x 8 rows, period 33, delay 5, 370 local cycles/);
const match=result.match(/PASS local words\s+(\d+) rows\s+(\d+) blocked\s+(\d+) first_ns\s+(\d+) longest_gap_ns\s+(\d+)/);
assert.ok(match,result);
const [localWords,localRows,blocked,firstNs,longestGapNs]=match.slice(1).map(Number);
const report={timing,estimate,stall,firstBoundNs:first.firstNs,localWords,localRows,
  blocked,firstNs,longestGapNs,passRows:vectors.filter(x=>status(x).every(Boolean)).length};
write('result.json',JSON.stringify(report,null,2));
console.log(result.trim());
console.log('PASS timing bounds',first.firstNs,estimate.nextNs,'ns, first and later transfers');
