'use strict';
// Small, standalone check for units, escaped names, conditional-arc folding,
// pin-specific interconnect, and the cell-delay negative control.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const prepare = require('./prepare');
const source = String.raw`
module tt_um_easyverify(input a, output x);
    sg13cmos5l_buf_1 \unit.pipe[1] (.X(x), .A(a));
endmodule
`;
const sdf = String.raw`
(DELAYFILE (DESIGN "tt_um_easyverify") (TIMESCALE 1ns) (DIVIDER /)
  (CELL (CELLTYPE "tt_um_easyverify") (INSTANCE)
    (DELAY (ABSOLUTE (INTERCONNECT a unit\.pipe\[1\]/A (0.011::0.017) (0.023)))))
  (CELL (CELLTYPE "sg13cmos5l_buf_1") (INSTANCE unit\.pipe\[1\])
    (DELAY (ABSOLUTE
      (COND B (IOPATH A X (0.1:0.2:0.305) (0.179)))
      (COND !B (IOPATH A X (0.265) (0.200)))))))
`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'ev-adapter-'));
try {
  const files = [];
  let library = '`timescale 1ns/10ps\nmodule sg13cmos5l_buf_1(output X, input A); buf (X,A); endmodule';
  if (process.argv[2]) {
    const model = name => path.resolve(process.argv[2], 'sg13cmos5l_'+name+'.v');
    library = fs.readFileSync(model('stdcell'), 'utf8');
    files.push(model('udp'));
  }
  assert.throws(()=>prepare(source,sdf.replace('0.023','broken'),library), /bad SDF delay/);
  assert.throws(()=>prepare(source,sdf.replace('/A','/UNKNOWN'),library), /unmatched wire/);
  assert.throws(()=>prepare(source,sdf.replaceAll('IOPATH','NOARC'),library), /empty SDF/);
  assert.throws(()=>prepare(source.replace('pipe','other'),sdf,library), /missing delays/);
  const prepared = prepare(source,sdf,library);
  assert.equal(prepare(source,sdf.replace('/A','.A').replace('DIVIDER /','DIVIDER .'),library).chip,prepared.chip);
  assert.equal(prepare(source,sdf.replace('0.179',''),library).report.emptyTransitions,1);
  assert.equal(prepared.report.mergedRecords,1);
  const bench = `
    \`timescale 1ps/1ps
    module probe;
      reg a=0;
      wire x;
      tt_um_easyverify dut(a,x);
      initial begin
        if (!$test$plusargs("wire_only")) $sdf_annotate("timing.sdf",dut);
        #1000; a=1;
        @(posedge x); $display("HIGH %0d",$time);
        #1000; a=0;
        @(negedge x); $display("LOW %0d",$time);
        $finish;
      end
      initial #5000 $fatal(1,"timeout");
    endmodule
  `;
  const run = (tool,...args) => execFileSync(tool,args,{cwd:tmp,encoding:'utf8',windowsHide:true});
  fs.writeFileSync(path.join(tmp,'timing.sdf'),prepared.sdf);
  fs.writeFileSync(path.join(tmp,'probe.v'),prepared.cells+'\n'+prepared.chip+'\n'+bench);
  run('iverilog','-g2012','-s','probe','-gspecify','-o','probe.vvp',...files,'probe.v');
  assert.match(run('vvp','probe.vvp','+wire_only'),/HIGH 1017\r?\nLOW 2040/);
  assert.match(run('vvp','probe.vvp'),/HIGH 1322\r?\nLOW 2545/);
  console.log('PASS SDF adapter: rise 17+305 ps, fall 23+200 ps, four rejected inputs');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
