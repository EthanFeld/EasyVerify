'use strict';

// The run generator combines adjacent equal levels. It leaves byte framing,
// checksums, transition rules and sampling rates to each protocol below.
const lsb=(v,n)=>Array.from({length:n},(_,k)=>(v>>>k)&1);
const msb=(v,n)=>lsb(v,n).reverse();
const xor=(a,b)=>a^b;
function trace(id,rate,expect,label,map=[0],options) {
  const runs=[];
  const spec={id,stack:[id],bus:'raw',rate,map,runs,expect,label};
  if (options) spec.options={[id]:options};
  function put(t,v) {
    if (runs.length && runs.at(-1)[1]===v) runs.at(-1)[0]+=t;
    else runs.push([t,v]);
  }
  return {spec,put};
}

function can() {
  const {spec,put}=trace('can',10000000,'Data byte 0: 0xa5','CAN 2.0A data frame, ID 123h');
  const raw=[0,...msb(0x123,11),0,0,0,...msb(1,4),...msb(0xa5,8)];
  let crc=0;
  for (const bit of raw)
    crc=((crc<<1)&0x7fff)^((bit^(crc>>14))?0x4599:0);
  put(120,1);
  let last=1, count=0;
  for (const bit of [...raw,...msb(crc,15)]) {
    put(10,bit);
    count=last===bit?count+1:1;
    last=bit;
    if (count===5) {
      last^=1;
      put(10,last);
      count=1;
    }
  }
  put(10,1); // CRC delimiter
  put(10,0); // ACK
  put(130,1); // ACK delimiter, EOF and bus idle
  return spec;
}

function miller() {
  const {spec,put}=trace('miller',1060000,'0110 1000','Miller delay code 0x16, LSB first',
    [0],{edge:'either'});
  let level=0, prev=0;
  put(20,level);
  for (const bit of lsb(0x16,8)) {
    if (!bit && !prev) level^=1;
    put(5,level);
    if (bit) level^=1;
    put(5,level);
    prev=bit;
  }
  put(40,level);
  return spec;
}

function remote() {
  const {spec,put}=trace('rc_encode',40000,'Address 0x45 23 1','EV1527 remote address 12345h, keys 0 and 2',
    [0],{linecoding:'xx1527'});
  put(40,0);
  for (const bit of [...lsb(0x12345,20),...lsb(5,4)]) {
    put(bit?36:12,1);
    put(bit?12:36,0);
  }
  put(12,1);
  put(31*12,0);
  return spec;
}

function sda() {
  const {spec,put}=trace('sda2506',1000000,'Write to 2D: A5','SDA2506 EEPROM write command',[0,1,2]);
  put(20,4);
  for (const b of [...lsb(0xa5,8),...lsb(0x2d,7),1]) {
    put(10,4|b<<1);
    put(10,5|b<<1);
  }
  put(10,6);
  put(10,4);
  put(100,0);
  put(20,4);
  return spec;
}

function maple() {
  const {spec,put}=trace('maple_bus',20000000,'Cksum: 21','Maple bus command 01 with XOR checksum',[0,1]);
  put(20,3);
  put(5,2);
  for (let k=0;k<4;k++) {
    put(5,0);
    put(5,2);
  }
  put(5,3);
  // SDCKA and SDCKB exchange roles after every falling edge.
  const frame=[0,0x20,0,1];
  for (const byte of [...frame,frame.reduce(xor)]) {
    let clock=1;
    for (const bit of msb(byte,8)) {
      const data=bit*(clock^3);
      put(5,clock|data);
      put(5,data);
      clock^=3;
    }
    put(5,3);
  }
  for (const v of [1,0,1,0]) put(5,v);
  put(20,3);
  return spec;
}

function qi() {
  const {spec,put}=trace('qi',64000,'Signal Strength: 1$','Qi signal-strength packet with odd parity and XOR checksum');
  let level=0;
  const bit=b=>{
    put(16,level^=1);
    if (b) level^=1;
    put(16,level);
  };
  put(96,0);
  for (let i=0;i<11;i++) bit(1);
  const data=[0x01,0x01];
  for (const b of [...data,data.reduce(xor)]) {
    const bits=lsb(b,8);
    [0,...bits,bits.reduce(xor,1),1].forEach(bit);
  }
  put(96,level^1);
  return spec;
}

function pjdl(id,payload) {
  const {spec,put}=trace(id,1000000,id==='pjon'?'PAYLOAD a5 5a':'INIT 2a 00 06',
    id==='pjon'?'PJON local packet with two CRC8 fields':'PJDL mode 4 frame, receiver 42');
  spec.options={pjdl:{mode:4}};
  if (id==='pjon') spec.stack=['pjdl','pjon'];
  function crc8(bytes) {
    let r=0;
    for (const byte of bytes) {
      r^=byte;
      for (let i=0;i<8;i++) r=(r>>>1)^((r&1)?0x97:0);
    }
    return r;
  }
  const packet=[42,0,5+payload.length];
  packet.push(crc8(packet),...payload);
  packet.push(crc8(packet));
  function pad() {
    put(60,1);
    put(26,0);
  }
  put(350,0);
  for (let i=0;i<3;i++) pad();
  for (const b of packet) {
    pad();
    for (const bit of lsb(b,8)) put(26,bit);
  }
  put(380,0);
  return spec;
}

function pdi() {
  const {spec,put}=trace('avr_pdi',8000000,'LDCS status 0x02','AVR PDI status register read',[0,1]);
  put(20,3);
  // Synchronous UART, LSB first, even parity and two stop bits.
  for (const b of [0x80,0x02]) {
    const data=lsb(b,8);
    for (const v of [0,...data,data.reduce(xor),1,1]) {
      put(4,v<<1);
      put(4,v<<1|1);
    }
  }
  put(12,2);
  put(12,3);
  return spec;
}

function lfast(sipi=false) {
  const {spec,put}=sipi
    ? trace('sipi',40000000,'CRC OK','SIPI trigger with acknowledgement requested on LFAST channel B')
    : trace('lfast',40000000,'Enable slave interface transmitter','LFAST interface control, 5 Mbaud');
  if (sipi) spec.stack=['lfast','sipi'];
  put(40,0);
  // The SIPI variant uses tag 1, trigger 0x0C, channel 1, CRC16-CCITT
  // of 2C 02 with initial value FFFF. Both headers assert CTS.
  const frame=sipi ? [0x2b,0x2c,0x02,0x7e,0xc6] : [0x01,0x31];
  for (const b of [0xa8,0x4b,...frame])
    for (const bit of msb(b,8)) put(8,bit);
  if (sipi) put(8,1); // Request sleep after the transfer.
  put(60,0);
  return spec;
}

function swim() {
  const {spec,put}=trace('swim',8000000,'system reset','STM8 SWIM synchronization and acknowledged reset');
  put(50,1);
  put(256,0);
  put(44,1);
  // Host start, SRST opcode, even parity, target ACK.
  for (const bit of [0,0,0,0,0,1]) {
    put(bit?4:40,0);
    put(bit?40:4,1);
  }
  put(80,1);
  return spec;
}

function spdif() {
  const {spec,put}=trace('spdif',24576000,'Audio 0x123450','S/PDIF 24-bit word in a 48 kHz stream');
  let level=0;
  function pulse(halfCells) {
    put(4*halfCells,level);
    level^=1;
  }
  // Lead-in gives the receiver all three pulse widths for clock acquisition.
  [2,2,1,1,2,3,2,1,2,2,2].forEach(pulse);
  [3,3,1,1].forEach(pulse); // B preamble
  const data=[...lsb(0x123450,24),0,0,0];
  for (const bit of [...data,data.reduce(xor)]) {
    if (bit) { pulse(1);pulse(1); }
    else pulse(2);
  }
  pulse(3);
  return spec;
}

function ook() {
  const {spec,put}=trace('ook_vis',100000,'^b6$','OOK alternating preamble followed by byte B6');
  spec.stack=['ook','ook_vis'];
  spec.options={ook:{decodeas:'NRZ'},ook_vis:{displayas:'Byte - Hex'}};
  put(80,0);
  for (const b of [0xaa,0xaa,0xb6,0x59])
    for (const bit of msb(b,8)) put(10,bit);
  put(120,0);
  return spec;
}

function oregon() {
  const {spec,put}=trace('ook_oregon',20480,'[+]23[.]5','Oregon v3 channel 1 reports 23.5 C and 56% humidity');
  spec.stack=['ook','ook_oregon'];
  spec.options={ook:{preamble:'1111'}};
  // F824 sensor ID, channel, rolling code, flags, BCD temperature and humidity.
  const fields=[15,8,2,4,1,4,10,0,5,3,2,0,6,5,0];
  const sum=fields.reduce((a,b)=>a+b);
  fields.push(sum&15,sum>>4);
  put(40,0);
  for (const bit of [...Array(24).fill(1),0,1,0,1,...fields.flatMap(n=>lsb(n,4))]) {
    put(10,bit);
    put(10,bit^1);
  }
  put(100,0);
  return spec;
}

function usbPD() {
  const {spec,put}=trace('usb_power_delivery',4800000,'SNK\\[0\\]: GET SOURCE CAP',
    'USB PD 2.0 sink requests source capabilities on CC1');
  const header=Buffer.from([0x47,0x00]);
  const bytes=Buffer.alloc(6);
  header.copy(bytes);
  bytes.writeUInt32LE(require('node:zlib').crc32(header),2);
  const code=[30,9,20,21,10,11,14,15,18,19,22,23,26,27,28,29];
  const symbols=[24,24,24,17]; // SOP
  for (const b of bytes) symbols.push(code[b&15],code[b>>4]);
  symbols.push(13); // EOP
  const preamble=Array.from({length:64},(_,i)=>i&1);
  let level=0;
  put(64,0);
  for (const b of [...preamble,...symbols.flatMap(v=>lsb(v,5))]) {
    put(8,level^=1);
    if (b) level^=1;
    put(8,level);
  }
  put(80,level^1); // Closing transition and idle gap.
  put(40,level);
  return spec;
}

module.exports=function misc() {
  return [can(),miller(),remote(),sda(),maple(),qi(),pjdl('pjdl',[0x42]),pjdl('pjon',[0xa5,0x5a]),
    pdi(),lfast(),lfast(true),swim(),spdif(),ook(),oregon(),usbPD()];
};
