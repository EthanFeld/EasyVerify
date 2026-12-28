'use strict';
// Synthesize the external two-wrapper demonstration at the digital interface.
const fs=require('node:fs');
const path=require('node:path');
// ABC parses # in a Windows temporary directory name as a script comment.
// The shared tool launcher snapshots the environment on import.
if (process.platform==='win32' && (process.env.TEMP+process.env.TMP).includes('#')) {
  const out=path.resolve(__dirname,'../../out');
  fs.mkdirSync(out,{recursive:true});
  process.env.TEMP=process.env.TMP=out;
}
const {work,copy,run}=require('../../cluster/fabric/tools');
const dir=work('ethernet-area');
const {tx,rx}=require('./program').build(dir);
copy(dir,'ev_core.v','tt_um_easyverify.v');
for (const file of ['ev_eth_mac.sv','ev_eth_link.sv'])
  fs.copyFileSync(path.join(__dirname,file),path.join(dir,file));

const script=[
  'read_verilog -sv ev_core.v tt_um_easyverify.v ev_eth_mac.sv ev_eth_link.sv',
  'synth_gowin -family gw2a -top ev_eth_link -noiopads -json ev_eth_link.json',
  'delete t:$scopeinfo', // Flattened hierarchy metadata, no hardware.
  'check -assert -mapped',
  'tee -o stat.json stat -json'
];
fs.writeFileSync(path.join(dir,'area.ys'),script.join('\n')+'\n');
run(dir,'yosys','-q','-l','area.log','-s','area.ys');
const stat=JSON.parse(fs.readFileSync(path.join(dir,'stat.json'),'utf8'));
const cells=stat.design.num_cells_by_type;
// Gowin's BRAM mapper can warn about out-of-range slices for narrow DPBs.
// Check actual active data pins and any loads on the unused output lanes.
if (cells.DPB) {
  const top=JSON.parse(fs.readFileSync(path.join(dir,'ev_eth_link.json'),'utf8')).modules.ev_eth_link;
  const parts=Object.values(top.cells);
  const low=new Set(['0',...parts.filter(c=>c.type==='GND').flatMap(c=>c.connections.G)]);
  const loads=new Set(Object.values(top.ports).filter(p=>p.direction==='output').flatMap(p=>p.bits));
  for (const c of parts) for (const [pin,bits] of Object.entries(c.connections))
    if (c.port_directions[pin]==='input') for (const bit of bits) loads.add(bit);
  for (const c of parts.filter(c=>c.type==='DPB')) for (const [i,p] of ['A','B'].entries()) {
    const width=parseInt(c.parameters['BIT_WIDTH_'+i],2), pins=c.connections;
    const writes=!low.has(pins['WRE'+p][0]);
    if (!width || (writes && pins['DI'+p].slice(0,width).includes('x')) ||
        pins['DO'+p].slice(width).some(bit=>loads.has(bit)))
      throw Error('Check DPB port '+p+' width and connections in ev_eth_link.json');
  }
  console.log('Checked active DPB write data and unused output lanes.');
}
function count(pattern) {
  return Object.entries(cells).reduce((n,[type,k])=>pattern.test(type)?n+k:n,0);
}
const lut=count(/^LUT[1-4]$/), ff=count(/^DFF/), alu=count(/^ALU$/);
const ram=count(/^RAM16SDP[124]$/), bsram=count(/^(SP(X9)?|S?DP(X9)?B)$/);
if (!lut || !ff || stat.design.num_memories || stat.design.num_processes)
  throw Error('Unexpected mapping for ev_eth_link, inspect area.log and stat.json');
console.log(stat.creator);
console.log('ev_eth_link | GW2A | TX '+tx.length+' words | RX '+rx.length+' words');
for (const [name,n,capacity] of [
  ['LUT1..4',lut,20736],['DFF variants',ff,15552],['B-SRAM',bsram,46]
]) console.log(name,n+'/'+capacity,'('+((100*n)/capacity).toFixed(1)+'%)');
console.log('Separate primitives:',alu,'ALU,',ram,'RAM16SDP,',count(/^MUX2_LUT/),'wide LUT muxes');
console.log('Pre-packing counts only. See stat.json for the full cell histogram.');
