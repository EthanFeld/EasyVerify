'use strict';
// Independent peer fixtures. No assembler, optimizer or engine model is imported.
// A pin record consists of (direction << 4) | (value & direction).
const assert = require('node:assert/strict');
function peer(name,bad=false) {
  const levels=[[-1,0]];
  switch(name) {
    case 'microwire':
      // Emulated x8 EEPROM changes DO 200 ns after each rising edge.
      for(let i=0;i<8;i++) levels.push([1272+120*i,0xb6>>(7-i)&1 ? 8 : 0]);
      break;
    case 'ps2': {
      levels[0][1]=3;
      let t=200;
      // 0x6b, odd parity and a stop bit. Unequal clock periods.
      for (const [i,d] of [0,1,1,0,1,0,1,1,0,0,bad?0:1].entries()) {
        levels.push([t,2|d],[t+700,d],[t+2700,2|d]);
        t+=4000+100*(i%4);
      }
      break;
    }
    case 'onewire':
      levels[0][1]=1;
      levels.push([40,0],[bad?5040:30040,1]);
      break;
    case 'pdm':
      // New data after the low transition, held through the rising edge.
      for(const [i,x] of Buffer.from('61bf034ea7d295c0','hex').entries())
        for(let j=0;j<8;j++) levels.push([(i*8+j)*30+4, x>>(7-j)&1 ? 2 : 0]);
      break;
    case 'hx711':
      for(let i=0;i<(bad?24:25);i++) levels.push([60+120*i,2],[120+120*i,0]);
      break;
  }
  return levels;
}
function verify(name,r) {
  const {d,rx,fault}=r;
  assert.equal(fault,0,'unexpected timeout');
  const N=d.length;
  function fixed(t,n,w) {
    assert(t>=0 && t+n<=N,'truncated waveform');
    for(let k=t;k<t+n;k++) if(d[k]!==w)
      assert.fail(name+' at tick '+k+' expected '+w+' got '+d[k]);
  }
  function transitions(t,n,half,mask) {
    const serial=[];
    for(let i=0;i<n;i++) {
      const base=t+2*i*half, data=d[base]&1;
      fixed(base,half,mask|data); fixed(base+half,half,mask|data|2);
      serial.push(data);
    }
    return serial;
  }
  const num=bits=>bits.reduce((n,b)=>n*2+b,0);
  function bytes(bits) {
    const result=[];
    for(let k=0;k<bits.length;k+=8) result.push(num(bits.slice(k,k+8)));
    return result;
  }
  switch(name) {
    case 'microwire':
      assert.equal(N,2281);
      assert.equal(num(transitions(0,18,60,0x74)),0x33500);
      fixed(2160,60,0x74); fixed(2220,61,0x70);
      assert.deepEqual(rx,[0xb6]);
      return 'READ 0x35 -> 0xb6';
    case 'ps2':
      fixed(0,N,0); assert.equal(N,200+10*4000+1300+2700+4);
      assert.deepEqual(rx,[0xd6]); // reverse of 0x6b, captured in arrival order
      return '0x6b, 11 clock pulses';
    case 'i2s': {
      assert.equal(N,1341);
      const b=transitions(0,16,20,0x70).concat(transitions(640,16,20,0x74),
        transitions(1280,1,20,0x70));
      fixed(1320,21,0x70);
      assert.equal(num(b.slice(1,17)),0x96ac);
      assert.equal(num(b.slice(17)),0x53e1);
      return 'left 0x96ac, right 0x53e1';
    }
    case 'rc5': {
      assert.equal(N,14*889+2);
      const msg=[];
      for(let k=0;k<14;k++) {
        const b=d[k*889+444]&1;
        fixed(k*889,444,0x11-b); fixed(k*889+444,445,0x10+b);
        msg.push(b);
      }
      fixed(N-2,2,0x10);
      assert.deepEqual([num(msg.slice(0,3)),num(msg.slice(3,8)),num(msg.slice(8))],[6,5,33]);
      return 'toggle 0, address 5, command 33';
    }
    case 'ws2801':
      assert.deepEqual(bytes(transitions(0,24,30,0x30)),[37,167,73]);
      assert.equal(N,37441); fixed(1440,N-1440,0x30);
      return 'RGB 25 a7 49, 600 us latch';
    case 'wiegand': {
      assert.equal(N,13001);
      const b=[];
      for(let i=0;i<26;i++) {
        const bit=+(d[i*500]===0x20);
        fixed(i*500,12,bit?0x20:0x10); fixed(i*500+12,488,0);
        b.push(bit);
      }
      fixed(N-1,1,0);
      const odd=xs=>xs.filter(Boolean).length%2;
      assert.equal(odd(b.slice(0,13)),0); assert.equal(odd(b.slice(13)),1);
      assert.equal(num(b.slice(1,25)),0x17c4a2);
      return 'facility 23, card 50338, parity OK';
    }
    case 'onewire':
      assert.equal(N,39042); fixed(0,31840,0);
      fixed(31840,7200,0x10); fixed(39040,2,0);
      return '30 us delay, 120 us presence';
    case 'midi': {
      assert.equal(N,57600); const msg=[];
      for(let i=0;i<3;i++) {
        const t=i*19200; let v=0;
        fixed(t,1920,0x10); fixed(t+17280,1920,0x11);
        for(let j=0;j<8;j++) {
          const edge=t+(1+j)*1920, b=d[edge]&1;
          fixed(edge,1920,0x10+b); v|=b<<j;
        }
        msg.push(v);
      }
      assert.deepEqual(msg,[144,60,96]); assert.equal(rx.at(-1),3);
      return '90 3c 60 at 31,250 baud';
    }
    case 'apa102': {
      assert.equal(N,2317);
      const b=bytes(transitions(0,96,12,0x30));
      assert.deepEqual(b,[0,0,0,0,239,19,43,87,255,255,255,255]);
      fixed(2304,13,0x30);
      return 'brightness 15, BGR 13 2b 57';
    }
    case 'pdm':
      assert.equal(N,1920);
      for(let t=0;t<N;t+=30) { fixed(t,15,0x10); fixed(t+15,15,0x11); }
      assert.equal(Buffer.from(rx).toString('hex'),'61bf034ea7d295c008');
      return '64 samples at 2 MHz';
    case 'hx711': {
      assert.equal(N,3004);
      const bits=[]; fixed(0,63,0x10);
      for(let i=0;i<24;i++) {
        const start=63+120*i, b=d[start]&1;
        bits.push(b); fixed(start,120,0x10+b);
      }
      assert.equal(num(bits),0x33ccaa); fixed(2943,N-2943,0x11);
      return 'sample 33 cc aa, 25 clocks';
    }
    case 'manchester': {
      assert.equal(N,1536); assert.equal(rx.at(-1),64);
      const octets=[];
      for(let t=0;t<N;t+=48) {
        let byte=0;
        for(let j=0;j<8;j++) {
          const k=t+6*j, bit=d[k+3]&1;
          fixed(k,3,0x11-bit); fixed(k+3,3,0x10+bit);
          byte |= bit<<j;
        }
        octets.push(byte);
      }
      assert.equal(Buffer.from(octets).toString('hex'),
        '55555555555555d5ffffffffffff02000000000188b545617379566572696679');
      return '256 bits at 10 Mbit/s';
    }
    default: assert.fail('missing monitor');
  }
}
module.exports={peer,verify};
