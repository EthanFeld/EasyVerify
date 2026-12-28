'use strict';

// Slots are sent least significant bit first. Each frame is the combined
// single-wire stream, including both controller requests and device replies.
function crc(bytes,poly) {
  let r=0;
  for (const b of bytes) {
    r^=b;
    for (let i=0;i<8;i++) r=(r>>>1)^((r&1)?poly:0);
  }
  return r;
}
function withCrc8(bytes) {
  return [...bytes,crc(bytes,0x8c)];
}
function match(id,family,data,expect,label) {
  const rom=withCrc8([family,0x01,0x23,0x45,0x67,0x89,0xab]);
  return {id,stack:['onewire_link','onewire_network',id],bus:'onewire',
    frames:[[0x55,...rom,...data]],expect,label};
}
module.exports=function onewire() {
  // Write scratchpad at 0x0018 through the end of the 8-byte page.
  const write=[0x0f,0x18,0x00,0x45,0x61,0x73,0x79,0x56,0x65,0x72,0x69];
  const check=crc(write,0xa001)^0xffff;
  const scratch=withCrc8([0x91,0x01,0x4b,0x46,0x7f,0xff,0x0c,0x10]);
  return [
    match('ds2408',0x29,[0x5a,0xa5,0x5a,0xaa,0xa5],
      'Data: 0xa5 \\(bit-inversion correct: 0x5a\\)','DS2408 validates the PIO mask and its complement'),
    match('ds243x',0x33,[...write,check&255,check>>>8],
      'CRC: ok','DS2432 verifies an eight-byte scratchpad write by CRC16'),
    match('ds28ea00',0x42,[0xbe,...scratch],
      'Scratchpad data: 0x91','DS28EA00 reads the temperature low byte from a complete scratchpad')
  ];
};
