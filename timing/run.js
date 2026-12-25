'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const prepare = require('./prepare');
const [finalDir, corner, models] = process.argv.slice(2);
assert(finalDir && models && /^nom_(fast|slow|typ)_/.test(corner), 'usage: node timing/run.js FINAL CORNER STD_CELL_VERILOG_DIR');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'ev-delay-'));
const read = file => fs.readFileSync(file, 'utf8');
const write = (file,body) => fs.writeFileSync(path.join(tmp,file),body);
const lib = name => path.resolve(models,'sg13cmos5l_'+name+'.v');
const rtl = name => path.resolve(__dirname,'..','src',name + '.v');
function run(tool, args) {
  const p = spawnSync(tool,args,{cwd:tmp, encoding:'utf8', maxBuffer:32e6, timeout:900000, windowsHide:true});
  if (p.error) throw p.error;
  const log = p.stdout + p.stderr;
  if (p.status !== 0 || /warning|error|unable to|invalid|failed|not found/i.test(log.replace(/PASS .*/g,'')))
    throw Error(tool + ' failed\n' + log.slice(0,1500) + '\n' + log.slice(-500));
  return log;
}
try {
  const netlist = read(path.join(finalDir, 'nl', 'tt_um_easyverify.nl.v'));
  const sdf = read(path.join(finalDir, 'sdf', corner, 'tt_um_easyverify__'+corner+'.sdf'));
  console.log(corner, 'SDF header and sample arcs', sdf.slice(0,600),
    sdf.match(/\(CELL\s+\(CELLTYPE "sg13cmos5l_[\s\S]{0,440}/)?.[0]);
  const data = prepare(netlist,sdf,read(lib('stdcell')));
  console.log('Delay coverage',data.report);
  assert(data.report.timedCells > 6000 && data.report.nonzeroSinkWires > 1000);
  write('chip.v',data.chip);
  write('cells.v',data.cells);
  write('timing.sdf',data.sdf);
  for (const bench of ['tb_pair','tb_burst']) {
    const src = read(path.resolve(__dirname,'..','rtl',bench+'.v'));
    const end = src.lastIndexOf('endmodule');
    assert(end > 0 && /always #8333 clk/.test(src));
    const observe = `
    \`ifdef TIMED
      initial if (!$test$plusargs("wire_only")) $sdf_annotate("timing.sdf", dut);
    \`endif
    integer ev_seen=0;
    always @(posedge out[2]) if (req && !ev_seen) begin
        ev_seen = 1;
        $display("ACK_DELAY_PS %0d", ($time-8333) % 16666);
        if ($test$plusargs("wire_only")) $finish;
    end
    // Sample one picosecond before each falling edge, before any stimulus.
    always begin
        @(posedge clk); #8332;
        if (rst_n) $display("PORTS %h %h %h",out,oe,value & oe);
    end
    `;
    write('fixture.v',src.slice(0,end)+observe+src.slice(end));
    const flags = ['-g2012','-s',bench,'-o','test.vvp'];
    run('iverilog',[...flags,rtl('ev_core'),rtl('tt_um_easyverify'),'fixture.v']);
    const rtlLog = run('vvp',['test.vvp']);
    run('iverilog',[...flags,'-DTIMED','-gspecify',lib('udp'),'cells.v','chip.v','fixture.v']);
    const control = run('vvp',['test.vvp','+wire_only']);
    const glLog = run('vvp',['test.vvp']);
    const lag = s => Number(s.match(/ACK_DELAY_PS (\d+)/)[1]);
    const sample = s => s.split(/\r?\n/).filter(l=>l.startsWith('PORTS '));
    const a = sample(rtlLog), b = sample(glLog);
    console.log(bench, 'first ACK delay in ps', {rtl:lag(rtlLog),wireOnly:lag(control),sdf:lag(glLog)});
    assert.equal(lag(rtlLog),0);
    assert(lag(glLog)>lag(control) && lag(glLog)<8333,'missing or late SDF response');
    assert.match(glLog,/PASS /);
    assert.match(rtlLog,/PASS /);
    assert(a.length>1000);
    assert.equal(b.length,a.length);
    for (let i=0;i<a.length;i++) assert.equal(b[i],a[i],bench+' sample '+i);
    console.log(glLog.match(/PASS .*/)[0],a.length,'RTL and timed gate samples matched');
  }
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
