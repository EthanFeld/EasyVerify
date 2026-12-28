'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {root,work,run}=require('../../../cluster/fabric/tools');
const dir=process.env.EV_PROOF_PARENT ?
  fs.mkdtempSync(path.join(process.env.EV_PROOF_PARENT,'port-')) : work('translation-port');
const rtl=fs.readFileSync(path.join(root,'src/tt_um_easyverify.v'),'utf8');
fs.copyFileSync(path.join(root,'src/ev_core.v'),path.join(dir,'ev_core.v'));
fs.copyFileSync(path.join(__dirname,'loader.sv'),path.join(dir,'loader.sv'));
const probes=[
  'phase','words','staging','request','meta','synced','echo','furthest','span',
  'paired','burst','ends_in_halt','load_error','ready',
  'lane_a.wr','lane_a.wr_addr','lane_a.wr_data','lane_a.start',
  'lane_a.rst_n','lane_a.tx','lane_a.running','lane_a.chain',
  'lane_b.running','lane_b.wr','lane_b.start','lane_b.rst_n'
].map(n=>'tt_um_easyverify/'+n).join(' ');

function check(name,source,queries) {
  fs.writeFileSync(path.join(dir,name+'.v'),source);
  const script=[
    'read_verilog ev_core.v '+name+'.v','hierarchy -top tt_um_easyverify',
    'proc','flatten','expose '+probes,
    'read_verilog -sv loader.sv','prep -top loader -flatten',
    'opt -full','memory_map','opt -full','check -assert',...queries
  ];
  fs.writeFileSync(path.join(dir,name+'.ys'),script.join('\n')+'\n');
  run(dir,'yosys','-Q','-q','-l',name+'.log','-s',name+'.ys');
}

const pins='sat -seq 1 -show-ports ';
const edge='sat -seq 2 -prove-skip 1 -show-ports ';
check('original',rtl,[
  pins+'-verify -prove controls_ok 1 -dump_vcd controls_error.vcd',
  edge+'-verify -prove state_ok 1 -dump_vcd state_error.vcd',
  ...['clear','push','write','run'].map(event=>pins+'-falsify -prove '+event+
    '_seen 0 -dump_vcd '+event+'.vcd')
]);
console.log('PASS ordinary loader controls and staging transition, 4 witnesses');

// Reverse the staging direction only in a scratch copy. Require a
// counterexample on a scoped, accepted PUSH at byte position one.
const before='staging <= {ui_in, staging[23:8]};';
if (rtl.split(before).length!==2) throw Error('unexpected staging expression');
check('reversed',rtl.replace(before,'staging <= {staging[15:0], ui_in};'),[
  edge+'-set-at 1 push_seen 1 -falsify -prove state_ok 1 -dump_vcd reversed.vcd'
]);
console.log('PASS reversed byte order detected');
