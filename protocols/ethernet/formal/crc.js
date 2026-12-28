'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {work,run} = require('../../../cluster/fabric/tools');
const cwd = work('ethernet-crc');
const mac = fs.readFileSync(path.join(__dirname,'../ev_eth_mac.sv'),'utf8');

// Add read-only observation ports in a scratch copy, preserving the
// complete TX and RX state machines, serial output and verdict logic.
function expose(source,role,fields) {
  const port = 'module ev_eth_'+role+' (';
  const start = source.indexOf(port);
  const end = source.indexOf('endmodule',start);
  if (start<0 || end<0) throw Error('unexpected MAC structure');
  const ports = [], wires = [];
  for (const [name,bits] of Object.entries(fields)) {
    ports.push('output wire '+(bits>1 ? '['+(bits-1)+':0] ' : '')+'p_'+name+',');
    wires.push('assign p_'+name+'='+name+';');
  }
  return source.slice(0,start+port.length)+'\n'+ports.join('\n')+
    source.slice(start+port.length,end)+wires.join('\n')+'\n'+source.slice(end);
}
const tx = expose(mac,'tx',{crc:32,state:2,phase:3,index:6,octet:8,poison:1});
const rtl = expose(tx,'rx',{crc:32,synced:1,invalid:1,count:11,position:3});

function check(name, source, target) {
  const dir = path.join(cwd,name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'mac.sv'),source);
  fs.copyFileSync(path.join(__dirname,'crc_formal.sv'),path.join(dir,'crc_formal.sv'));
  const script = ['read_verilog -sv mac.sv crc_formal.sv',
    'prep -top crc_formal -flatten','memory_map','opt -full','check -assert'];
  // No reset assumption or initialized registers. Prove the transition
  // for every possible pre-state. Require witnesses for all three exits.
  const sat = 'sat -seq 2 -prove-skip 1 -show-ports ';
  if (target) {
    if (source===rtl) throw Error('mutation failed for '+name);
    script.push(sat+'-falsify -prove '+target+' 1 -dump_vcd detected.vcd');
  } else {
    script.push(sat+'-verify -prove step_ok 1 -prove stream_ok 1 -dump_vcd failure.vcd');
    for (const event of ['entered','finished','poisoned'])
      script.push(sat+'-falsify -prove '+event+' 0 -dump_vcd '+event+'.vcd');
  }
  fs.writeFileSync(path.join(dir,'proof.ys'),script.join('\n')+'\n');
  run(dir,'yosys','-Q','-q','-l','proof.log','-s','proof.ys');
  console.log('PASS Ethernet CRC',target ? name+' detected' :
    'all-state TX/RX transition and FCS induction, 3 witnesses');
}

check('original',rtl);
check('wrong-tx-tap',rtl.replace("32'hedb88320","32'hedb88321"),'step_ok');
check('wrong-residue',rtl.replace("32'hdebb20e3","32'hdebb20e2"),'step_ok');
check('wrong-fcs',rtl.replace('!crc[0] ^ (poison','crc[0] ^ (poison'),'stream_ok');
