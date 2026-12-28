'use strict';

const {token,data,encode}=require('../../protocols/usb');

// Packet CRCs cover the fields after the PID. Reuse IN's token fields for
// SETUP, and DATA0's empty payload + CRC for the DATA1 status response.
const bits=pid=>Array.from({length:8},(_,i)=>(pid>>>i)&1);
const ack=bits(0xd2), nak=bits(0x5a);
const setup=[...bits(0x2d),...token(0,0).slice(8)];
const emptyData1=[...bits(0x4b),...data([]).slice(8)];

function usb(id,transactions,expect,label) {
  const layers=['usb_signalling','usb_packet','usb_request'];
  const stack=layers.slice(0,layers.indexOf(id)+1);
  // Eight samples per low-speed bit. D+ is bit 0 and D- is bit 1.
  const runs=[];
  function emit(cells,pair) {
    if (runs.at(-1)?.[1]===pair) runs.at(-1)[0]+=8*cells;
    else runs.push([8*cells,pair]);
  }
  for (const transaction of transactions) {
    emit(16,2);
    for (const packet of transaction) {
      for (const symbol of encode(packet)) emit(1,symbol);
      emit(3,2);
    }
  }
  emit(16,2);
  return {id,stack,bus:'raw',rate:12000000,map:[0,1],runs,expect,label,
    options:{usb_signalling:{signalling:'low-speed'}}};
}

module.exports=function base() {
  return [
    {id:'spi',stack:['spi'],bus:'spi',frames:[[0x9f,0,0,0]],miso:[[0,0xef,0x40,0x18]],
      expect:'00 EF 40 18',label:'SPI receives a three-byte JEDEC identifier after a dummy byte'},
    {id:'i2c',stack:['i2c'],bus:'i2c',frames:[[0xa0,0x2b],[0xa1,0xca,0xfe]],repeated:true,
      expect:'Data read: FE',label:'I2C reads CA FE after repeated START and NACKs the second byte'},
    {id:'uart',stack:['uart'],bus:'uart',frames:[[0x45,0x56,0x32,0x30]],
      baud:38400,data:7,parity:'even',stop:2,options:{uart:{format:'ascii',rx_packet_len:4}},
      expect:'EV20',label:'UART assembles four ASCII characters at 38400 baud with 7E2 framing'},
    {id:'onewire_link',stack:['onewire_link'],bus:'onewire',frames:[[0x3c]],
      expect:'Entering overdrive mode',label:'1-Wire enters overdrive after Overdrive Skip ROM'},
    {id:'onewire_network',stack:['onewire_link','onewire_network'],bus:'onewire',
      frames:[[0x33,0x28,0xef,0xcd,0xab,0x56,0x34,0x12,0x7d]],
      expect:'ROM: 0x7d123456abcdef28',label:'1-Wire Read ROM returns family 28, serial and CRC8'},
    usb('usb_signalling',[[token(3,1),data([0xff,0xff]),ack]],
      'Stuff bit: 0','USB detects inserted zeros in a two-byte all-ones payload'),
    usb('usb_packet',[[token(37,2),nak]],
      'IN ADDR 37 EP 2','USB packet parser identifies the IN token for address 37 endpoint 2'),
    usb('usb_request',[[setup,data([0,5,37,0,0,0,0,0]),ack],[token(0,0),emptyData1,ack]],
      'SETUP out: .*00 05 25 00 00 00 00 00.*: ACK',
      'USB SET_ADDRESS 37 completes through the IN status transaction')
  ];
};
