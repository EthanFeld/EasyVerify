'use strict';

// Durations are integer sample clocks. One logic level per pin, with
// subcarriers already removed on IR and time signal receiver outputs.
function bits(n,width,lsb=false) {
  return Array.from({length:width},(_,i)=>(n>>>(lsb ? i : width-1-i))&1);
}
const parity = data=>data.reduce((p,b)=>p^b,0);
function frame(id,rate,expect,label,emit,map=[0],options={}) {
  const runs=[];
  function hold(ticks,value) {
    const last=runs.at(-1);
    if (last && last[1]===value) last[0]+=ticks;
    else runs.push([ticks,value]);
  }
  emit(hold);
  return {id,stack:[id],bus:'raw',rate,map,runs,expect,label,options:{[id]:options}};
}

function infrared() {
  return [
    frame('ir_nec',32000,'Matsui TV: 7','NEC sends key 7 with complementary address and command',put=>{
      put(64,1);
      put(288,0); put(144,1);
      for (const byte of [0x40,0xbf,0x07,0xf8]) {
        for (const bit of bits(byte,8,true)) {
          put(18,0); put(bit ? 54 : 18,1);
        }
      }
      put(18,0); put(128,1);
    }),
    frame('ir_rc5',36000,'Command: 16 [(]Volume up[)]','RC-5 television volume up with toggle set',put=>{
      put(100,1);
      for (const bit of [1,1,1,...bits(0,5),...bits(16,6)]) {
        put(32,bit); put(32,bit^1);
      }
      put(100,1);
    }),
    frame('ir_rc6',36000,'Data: 34','RC-6 mode 0 sends 34 hex to address 02',put=>{
      put(64,1); put(96,0); put(32,1);
      const word=[1,0,0,0,1,...bits(2,8),...bits(0x34,8)];
      for (const [i,bit] of word.entries()) {
        const half=i===4 ? 32 : 16; // Double-width toggle bit.
        put(half,bit^1); put(half,bit);
      }
      put(160,1);
    }),
    frame('ir_sirc',50000,'TV: Power','Sony 12-bit SIRC sends the TV power key',put=>{
      put(100,1); put(120,0); put(30,1);
      for (const bit of [...bits(0x15,7,true),...bits(1,5,true)]) {
        put(bit ? 60 : 30,0); put(30,1);
      }
      put(100,1);
    })
  ];
}

function sensors() {
  return [
    frame('sdq',1968500,'Byte: 0x56','SDQ sends a break and the two ASCII bytes EV at 98425 bit/s',put=>{
      put(40,1); put(40,0); put(20,1);
      for (const byte of [0x45,0x56]) {
        for (const bit of bits(byte,8,true)) {
          put(bit ? 5 : 15,0); put(bit ? 15 : 5,1);
        }
      }
      put(40,1);
    }),
    frame('am230x',250000,'Checksum: OK','AM2302 reports 51.2% RH and 25.6 C with a valid checksum',put=>{
      const fields=[2,0,1,0];
      const sum=fields.reduce((a,b)=>a+b,0)&255;
      put(25,1); put(250,0); put(8,1);
      put(20,0); put(20,1);
      for (const byte of [...fields,sum]) {
        for (const bit of bits(byte,8)) {
          put(13,0); put(bit ? 18 : 7,1);
        }
      }
      put(13,0); put(25,1);
    }),
    frame('caliper',1000000,'-12[.]34mm','Caliper reports a negative metric offset of 12.34 mm',put=>{
      put(120,0);
      for (const bit of [...bits(1234,16,true),...bits(0x10,8,true)]) {
        put(40,bit<<1); put(40,1|(bit<<1));
      }
      put(120,0);
    },[0,1]),
    frame('ps2',1000000,'Data: 1c','PS/2 keyboard sends the set 2 A make code with odd parity',put=>{
      const data=bits(0x1c,8,true);
      put(120,3);
      for (const bit of [0,...data,parity(data)^1,1]) {
        put(20,1|(bit<<1)); put(40,bit<<1); put(20,1|(bit<<1));
      }
      put(120,3);
    },[0,1])
  ];
}

function lighting() {
  return [
    frame('pwm',1000000,'37[.]500000%','PWM drives a 2.5 kHz output at 37.5% duty',put=>{
      put(100,0);
      for (let i=0;i<4;i++) { put(150,1); put(250,0); }
    }),
    frame('dali',48000,'Recall Scene 5','DALI group 3 recalls scene 5 at 1200 bit/s',put=>{
      put(100,1);
      for (const bit of [1,...bits(0x87,8),...bits(0x15,8)]) {
        put(20,bit^1); put(20,bit);
      }
      put(120,1);
    }),
    frame('dsi',24000,'Level: 80%','DSI sets the lighting level to 80% at 600 bit/s',put=>{
      // Start capture on the first half of the start symbol.
      for (const bit of [1,...bits(0xcc,8)]) {
        put(20,bit); put(20,bit^1);
      }
      put(120,0);
    })
  ];
}

function timeSignal() {
  const bcd=(n,width)=>bits(16*Math.floor(n/10)+(n%10),width,true);
  const even=field=>[...field,parity(field)];
  const date=[...bcd(26,6),...bcd(6,3),...bcd(12,5),...bcd(26,8)];
  const telegram=[...Array(18).fill(0),1,0,1,...even(bcd(34,7)),...even(bcd(12,6)),...even(date)];
  // 250 Hz keeps the testbench half-period below signed 32-bit picoseconds.
  return frame('dcf77',250,'Date parity: OK','DCF77 transmits Saturday 26 December 2026 at 12:34 CET',put=>{
    // The preceding minute's last pulse and missing second mark sync.
    put(25,0); put(25,1); put(475,0);
    for (const bit of telegram) {
      put(bit ? 50 : 25,1); put(bit ? 200 : 225,0);
    }
    put(250,0);
  });
}

function wiegand() {
  const data=[...bits(23,8),...bits(12345,16)];
  const word=[parity(data.slice(0,12)),...data,parity(data.slice(12))^1];
  return frame('wiegand',50000,'26 bits '+word.join(''),
    'Wiegand-26 sends facility 23 and card 12345 with both parity bits',put=>{
      put(50,3);
      for (const bit of word) { put(3,bit ? 1 : 2); put(97,3); }
      put(150,3);
    },[0,1]);
}

function morse() {
  const letters=['.','.-','...','-.--','...-','.','.-.','..','..-.','-.--'];
  return frame('morse',500,'^easyverify$','Morse spells EASYVERIFY with 100 ms dots',put=>{
    put(50,0);
    for (const letter of letters) {
      for (const mark of letter) {
        put(mark==='.' ? 50 : 150,1); put(50,0);
      }
      put(100,0); // Total gap between letters is three dots.
    }
    put(200,0); // Total word gap is seven dots.
  });
}

function vpw() {
  // OBD-II response to service 01 PID 0C. RPM = 0x1F40 / 4.
  const message=[0x48,0x6b,0x10,0x41,0x0c,0x1f,0x40];
  let crc=0xff;
  for (const byte of message) {
    crc^=byte;
    for (let i=0;i<8;i++) crc=((crc<<1)^(crc&0x80 ? 0x1d : 0))&255;
  }
  return frame('sae_j1850_vpw',1000000,'^0c 1f 40$',
    'J1850 VPW reports engine speed 2000 RPM in a mode 01 response',put=>{
      put(320,0); put(200,1);
      let level=0;
      for (const byte of [...message,crc^255]) {
        for (const bit of bits(byte,8)) {
          put(bit===level ? 64 : 128,level);
          level^=1;
        }
      }
      put(320,0);
    });
}

module.exports=function raw() {
  return [...infrared(),...sensors(),...lighting(),timeSignal(),wiegand(),morse(),vpw()];
};
