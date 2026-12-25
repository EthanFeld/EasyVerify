'use strict';
// Firmware generators. All durations are core clocks. Host framing is explicit.
// Bit extraction here is independent of the pin decoder in monitors.js.
const bits = (x,n) => [...x.toString(2).padStart(n,'0')].map(Number);
const parity = xs => xs.reduce((a,b) => a ^ b, 0);

function program(name) {
  let hz = 60e6, rows = [], code = [];
  const step = (n,v,e,mode='lit',rotate=0,sample='-') =>
    code.push(['step',n,v,e,mode,rotate,sample].join(' '));
  function hold(n,v,e) {
    for (;n>0;n-=512) step(Math.min(n,512),v,e);
  }
  const wait = (p,b,d=8192) => code.push(['wait',p,b,d].join(' '));
  function clocked(data, duration, select=0) {
    for (const bit of data) {
      step(duration,select|bit,3|select);
      step(duration,select|bit|2,3|select);
    }
  }
  switch (name) {
    case 'microwire':
      // P0 DI, P1 CLK, P2 CS, P3 DO. Sample 500 ns after each read edge.
      clocked([1,1,0,...bits(0x35,7)],60,4);
      for (let i=0;i<8;i++) {
        step(60,4,7); step(30,6,7); step(30,6,7,'lit',0,'p3');
      }
      step(60,4,7); step(60,0,7);
      break;
    case 'ps2':
      // Data and clock on P0 and P1. Frame validation is split with the host.
      wait(1,0); wait(0,0,1); wait(1,1);
      for (let i=0;i<8;i++) {
        wait(1,0); step(1,0,0,'lit',0,'p0'); wait(1,1);
      }
      wait(1,0); wait(1,1); // skip parity slot
      wait(1,0); wait(0,1,1); wait(1,1);
      break;
    case 'i2s': {
      const frame = [0,...bits(0x96ac,16),...bits(0x53e1,16)];
      for (let i=0;i<frame.length;i++) {
        const value = frame[i] | (i&16 ? 4 : 0);
        step(20,value,7); step(20,value|2,7);
      }
      step(20,0,7);
      break;
    }
    case 'rc5':
      hz=500000;
      for (const b of [1,1,0,...bits(5,5),...bits(0x21,6)]) {
        step(444,b^1,1); step(445,b,1);
      }
      step(1,0,1);
      break;
    case 'ws2801':
      clocked(bits(0x25a749,24),30);
      hold(36000,0,3);
      break;
    case 'wiegand': {
      hz=250000;
      const payload=bits(0x17c4a2,24);
      for(const bit of [parity(payload.slice(0,12)),...payload,1^parity(payload.slice(12))]) {
        step(12,0,1<<bit); step(488,0,0);
      }
      break;
    }
    case 'onewire':
      wait(0,0,65536);
      hold(28798,0,0);
      wait(0,0,1); // verify level near the end of a standard reset
      wait(0,1,36000);
      hold(1797,0,0);
      hold(7200,0,1);
      step(1,0,0);
      break;
    case 'midi':
      rows = [0x90,60,96];
      hold(1920,0,1);
      for (let i=0;i<8;i++) {
        for(let j=0;j<4;j++) step(480,0,1,'lsb',+(j===3));
      }
      hold(1919,1,1); // HALT contributes the last clock
      break;
    case 'apa102':
      clocked([...Array(32).fill(0),...bits(0xef132b57,32),...Array(32).fill(1)],12);
      step(12,0,3);
      break;
    case 'pdm':
      rows=Array(8).fill(0);
      for (let b=0;b<8;b++) {
        step(15,0,1); step(15-Number(b===7),1,1,'lit',0,'p1');
      }
      break;
    case 'hx711':
      step(1,0,1); // data ready
      for (const b of [...bits(0x33ccaa,24),1]) {
        wait(1,0); wait(1,1); step(1,b,1);
      }
      wait(1,0);
      break;
    case 'manchester': {
      // 32 bytes from preamble to part of the payload. Each row is four bits.
      const bytes = [...Array(7).fill(0x55),0xd5,...Array(6).fill(0xff),
        2,0,0,0,0,1,0x88,0xb5,...Buffer.from('EasyVerify')];
      for (const byte of bytes) {
        for (const nibble of [byte&15,byte>>4]) {
          let packed=0;
          for(let i=0;i<4;i++) packed=(packed<<2) | ((nibble>>i)&1 ? 1 : 2);
          rows.push(packed);
        }
      }
      for(let i=0;i<8;i++) step(i===7?2:3,0,1,'msb',1);
      break;
    }
    default: throw Error('missing implementation for '+name);
  }
  return {source:code.concat('halt','').join('\n'),hz,rows};
}
module.exports={program};
