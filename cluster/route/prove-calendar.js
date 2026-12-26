'use strict';
// For an arbitrary client and arbitrary 32-bit start, construct a service
// opportunity inside its window. Ask SAT to find a client whose opportunity
// is too late or for whom the actual generated RTL selects someone else.
const fs=require('node:fs');
const path=require('node:path');
const {work,run}=require('../fabric/tools');
const {build,examples}=require('./calendar');

function harness({blocks,classes,clients,depth}) {
  return [
    '`default_nettype none',
    'module deadline(input wire [31:0] start, client, output wire ok);',
    '  reg [31:0] target, mask;',
    '  reg [32:0] bound;',
    '  always @* begin',
    '    target=0; mask=0; bound=0;',
    ...blocks.map(({first,count,stride,offset})=>
      "    if (client>=33'd"+first+" && client<33'd"+(first+count)+") begin\n"+
      "      target=32'd"+offset+" + (client-32'd"+first+") * 32'd"+
        (stride===2**32?0:stride)+"; mask=32'd"+(count*stride-1)+";\n    end"),
    // Derive the window from the input requirements, not the decoder.
    ...classes.map(({first,count,every})=>
      "    if (client>=33'd"+first+" && client<33'd"+(first+count)+") bound=33'd"+every+";"),
    '  end',
    '  wire [31:0] distance=(target-start) & mask;',
    '  wire [31:0] opportunity=start+distance;',
    '  wire ['+(depth-1)+':0] selected;',
    '  ev_decode dut(opportunity,selected);',
    "  assign ok=(client>=33'd"+clients+") || (distance<bound && selected==client);",
    'endmodule',
    'module step_check(input wire clk, rst_n, commit, output wire ok);',
    '  wire [31:0] row;',
    '  wire ['+(depth-1)+':0] selected, reference;',
    '  ev_priority dut(clk,rst_n,commit,selected,row);',
    '  reg [31:0] next;',
    "  always @(posedge clk) next<=rst_n ? row+commit : 0;",
    '  ev_decode spec(next,reference);',
    '  assign ok=(row==next && selected==reference);',
    'endmodule',
    '`default_nettype wire',''
  ].join('\n');
}

function proveCalendar(name,{depth,needs}) {
  const dir=work('calendar-'+name);
  const {calendar}=build(dir,depth,'grant',needs);
  const write=(file,content)=>fs.writeFileSync(path.join(dir,file),content);
  write('harness.sv',harness(calendar));
  function solve(label,top,negative=false) {
    write(label+'.ys',[
      'read_verilog -formal -sv '+(negative?'damaged':'priority')+'.sv harness.sv',
      'prep -top '+top+' -flatten','opt -full','check -assert',
      'sat '+(top==='step_check'?'-seq 2 -prove-skip 1 ':'')+
        (negative?'-falsify -dump_vcd '+label+'.vcd':'-verify')+' -prove ok 1 -show-ports'
    ].join('\n')+'\n');
    run(dir,'yosys','-Q','-q','-l',label+'.log','-s',label+'.ys');
    console.log(negative?'PASS detected':'PASS',name,label);
  }
  solve('every-window','deadline');
  solve('reset-hold-advance-wrap','step_check');
  if(name==='sensors'){
    const src=fs.readFileSync(path.join(dir,'priority.sv'),'utf8');
    write('damaged.sv',src.replace("phase = 32'd2 +","phase = 32'd0 +"));
    solve('missing-client','deadline',true);
    write('damaged.sv',src.replace('else if (commit)','else if (!commit)'));
    solve('counter-moves-on-stall','step_check',true);
  }
}

for (const name of ['sensors','million']) proveCalendar(name,examples[name]);
proveCalendar('sparse',{depth:4,needs:[{count:3,every:8},{count:5,every:32}]});
