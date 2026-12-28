'use strict';

// Captures are [duration in samples, packed pin levels]. The channel order
// follows each upstream decoder. Keep setup time before every sample edge.
const lsb=(value,n)=>Array.from({length:n},(_,i)=>(value>>>i)&1);
const msb=(value,n)=>lsb(value,n).reverse();
const parity=bits=>bits.reduce((acc,b)=>acc^b,0);
const clock=(words,mask=1)=>words.flatMap(v=>[[4,v],[4,v|mask]]);

module.exports=function parallel() {
  const devices=[];
  function add(id,width,rate,runs,expect,label,settings={},stack=[id]) {
    const map=Array.from({length:width},(_,i)=>i);
    const options=Object.keys(settings).length ? {[id]:settings} : {};
    const merged=[];
    for (const [ticks,value] of runs) {
      if (merged.at(-1)?.[1]===value) merged.at(-1)[0]+=ticks;
      else merged.push([ticks,value]);
    }
    devices.push({id,stack,bus:'raw',rate,map,runs:merged,expect,label,options});
  }

  // JTAG TDI, TDO, TCK, TMS. TAP reset, idle, capture and shift the IR.
  const tap=[1,1,1,1,1,0,1,1,0,0].map(tms=>tms<<3);
  for (const [i,bit] of lsb(0x9,4).entries())
    tap.push(bit | (i===0?2:0) | (i===3?8:0));
  tap.push(8,0);
  add('jtag',4,1000000,[...clock(tap,4),[8,0]],
    'IR TDI: 1001 [(]0x9[)], 4 bits','JTAG shifts four instruction bits and updates IR');

  // I2S word select changes one clock before the new MSB.
  const left=msb(0x5ac3,16).map((bit,i)=>(bit<<2)|(i===15?2:0));
  add('i2s',3,4000000,[[4,2],...clock([0,...left]),[8,2]],
    'Left channel: 00005ac3','I2S decodes a left-channel 16-bit sample');
  const slots=msb(0x3ca7,16).map(bit=>bit<<2);
  add('tdm_audio',3,4000000,[...clock([2,...slots]),[8,0]],
    'Channel 2: a7','TDM extracts the second eight-bit slot',{bps:8,channels:2});

  // Clause 22 preamble, start, write, PHY, register, turnaround and data.
  const mdio=[...Array(32).fill(1),0,1,0,1,...msb(3,5),...msb(4,5),1,0,...msb(0x01e1,16)];
  add('mdio',2,8000000,[...clock(mdio.map(bit=>bit<<1)),[4,2]],
    'WRITE: 01E1 PHYAD: 03 REGAD: 04','MDIO sets the advertised capabilities of PHY 3');

  // SWD request sampled on rising edges. Leave the first falling edge
  // for turnaround, then sample ACK, DPIDR and parity on falling edges.
  const req=lsb(0xa5,8), idcode=lsb(0x2ba01477,32);
  const reply=[1,0,0,...idcode,parity(idcode)];
  add('swd',2,8000000,[...clock(req.map(bit=>bit<<1)),[4,2],
    ...reply.flatMap(bit=>[[4,1|(bit<<1)],[4,bit<<1]]),[4,1],[4,0]],
    '0x2ba01477','SWD reads a synthetic debug port identification word');

  // Two status polls with no start bit. SO is low on the first poll and
  // high on the second. The EEPROM case below exercises actual shift data.
  add('microwire',4,1000000,[[8,0],[32,1],[8,0],[8,8],[16,9],[8,8]],
    'Ready','Microwire status changes from busy to ready');
  const command=[1,1,0,...msb(0x2b,8),...Array(16).fill(0)];
  const data=[...Array(11).fill(0),...msb(0x5ad3,16)];
  const io=command.flatMap((bit,i)=>[
    [4,1|(bit<<2)|((data[i-1]??0)<<3)],[4,3|(bit<<2)|(data[i]<<3)]
  ]);
  add('eeprom93xx',4,1000000,[[8,0],...io,[4,1|(data.at(-1)<<3)],[8,0]],
    'Data: 0x5ad3','93xx serial EEPROM reads a 16-bit word at address 2B hex',
    {},['microwire','eeprom93xx']);

  // SLE44xx RST, CLK, IO. Enter command with IO falling while CLK is
  // high. Read the final main-memory byte and end after one octet.
  const read=[0x30,0xff,0].flatMap(b=>lsb(b,8)).map(bit=>bit<<2);
  const out=lsb(0x65,8).map(bit=>bit<<2);
  add('sle44xx',3,1000000,[[8,6],[4,2],...clock(read,2),[4,0],[4,2],[4,6],
    ...clock(out,2),[8,4]],
    'read main memory, addr ff','SLE44xx requests the final main-memory byte');

  add('stepper_motor',2,100000,Array.from({length:5},()=>[[45,2],[5,3]]).flat().concat([[45,2]]),
    '3 steps$','Stepper position advances through three steps');
  const gray=Array.from({length:13},(_,i)=>[20,[0,1,3,2][i%4]]);
  // 20 / 10240 = 1/512 second exactly. This keeps the upstream running
  // average identical across Python versions with different float sums.
  add('graycode',2,10240,gray,
    '^[+]2$','Quadrature count crosses two turns at four edges per turn',{edges:4});

  // WS2812 GRB on the wire, RGB in the displayed colour.
  const pixels=msb(0x8a12d4,24).flatMap(bit=>bit ? [[3,1],[2,0]] : [[1,1],[4,0]]);
  add('rgb_led_ws281x',1,4000000,[[8,0],...pixels,[220,0]],
    '#128ad4','WS2812 translates GRB to RGB colour 128AD4');

  // Playback device 1 to TV. EOM follows the opcode. Both blocks are ACKed.
  const cec=[...msb(0x40,8),0,0,...msb(0x04,8),1,0];
  add('cec',1,7500,[[10,1],[28,0],[6,1],
    ...cec.flatMap(bit=>bit ? [[5,0],[13,1]] : [[11,0],[7,1]]),[48,1]],
    'OPC: IMAGE_VIEW_ON .*R: ACK','HDMI CEC requests Image View On');

  // Synthetic EM4100 frame with ten rows of even parity, column parity
  // and stop bit. The next header starts to close the last bit interval.
  const tag=[0,...Array(9).fill(1)]; // Include the preceding stop bit.
  let columns=0;
  for (const digit of [1,2,3,4,5,6,7,8,9,0]) {
    const bits=msb(digit,4);
    tag.push(...bits,parity(bits));
    columns^=digit;
  }
  tag.push(...msb(columns,4),0,1);
  add('em4100',1,15625,tag.flatMap(bit=>[[4,bit],[4,1-bit]]),
    'Tag: 1234567890','EM4100 checks row and column parity of a synthetic code');
  return devices;
};
