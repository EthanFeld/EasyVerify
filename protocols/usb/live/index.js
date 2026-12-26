'use strict';
// Three fixed programs. Neither the PID, length, payload, nor stuffing
// positions are encoded in the instruction stream.
const {compact,emit} = require('../../../ev');
const {token,data} = require('..');
const fs = require('node:fs');
const path = require('node:path');

// P0=D+, P1=D-, P2=serial input, P3=request (looped back on reads).
// P3 high requests VALID, low requests DATA. One symbol is 40 clocks.
// State lives entirely in the program counter and the output registers.
function serializer() {
  const a=[
    '; Fetch the first SYNC zero without driving the USB pair.',
    'step 18 8 8', 'wait 2 1 1', 'step 20 0 8', 'wait 2 0 1'
  ];
  for (const [line,same,other] of [[1,'K','J'],[2,'J','K']]) {
    for (let count=0;count<6;count++) {
      // A zero changes polarity and clears the run. A one falls through.
      a.push(same+count+':', 'step 18 '+(8+line)+' 11', 'branch 2 0 end'+same,
        'step 20 '+line+' 11', 'branch 2 0 '+other+'0');
    }
    // The sixth one does not request a bit. Drive an extra transition
    // next cell whether more data follows or the packet ends here.
    a.push(same+'6:');
    if (same==='K') a.push('step 40 1 11'); // falls into J0
    else a.push('step 39 2 11','branch 3 0 K0');
  }
  a.push('endK:', 'step 20 1 11','branch 3 0 eop',
         'endJ:', 'step 21 2 11',
         'eop:', 'step 80 0 11','step 40 2 11','step 1 0 0','halt');
  return a.join('\n')+'\n';
}

// P0=serial output (looped back), P1=request. One burst row streams
// four raw bits. The final sentinel row takes the early exit.
function feeder() {
  const a=['; A high request asks for VALID and a low request for DATA.'];
  for (let i=0;i<4;i++) {
    a.push('wait 1 1 512','step 1 0 1 lsb 1','wait 1 0 128');
    if (i===0) a.push('branch 0 0 release');
    a.push('step 1 0 1 lsb 1');
  }
  a.push('halt','release:','step 1 0 0','halt');
  return a.join('\n')+'\n';
}

// A separate listening node. The output is a synchronous bit stream,
// P2=decoded data and P3=valid. A mandatory stuff cell drives both low.
// P0 and P1 are the USB pair. P3 has local readback.
function receiver() {
  const a=['; Acquire SOP, then sample D+ and D- at consecutive center ticks.',
    'wait 0 1 2048','step 18 0 0','wait 1 0 1'];
  for (const [line,high,low,other] of [['K',0,1,'J'],['J',1,0,'K']]) {
    // Arrive from the opposite polarity. Both low means end of packet.
    a.push('maybe'+line+':','branch '+high+' 0 end');
    for (let count=0;count<6;count++) {
      a.push(line+count+':','step 38 '+(count ? 12 : 8)+' 12');
      if (!count) a.push(line+'check:');
      a.push('branch '+high+' 0 maybe'+other,'wait '+low+' 0 1');
    }
    // Six ones require a transition even before EOP. Delay the valid
    // stream by one empty cell, then use the opposite polarity's checks.
    a.push('step 38 12 12','wait '+high+' 0 1','wait '+low+' 1 1',
      'step 37 0 12','branch 3 0 '+other+'check');
  }
  a.push('end:','step 38 0 0','wait 0 0 1','wait 1 0 1',
    'step 38 0 0','wait 0 0 1','wait 1 1 1','halt');
  return a.join('\n')+'\n';
}

function raw(packet) {
  if (!Array.isArray(packet) || packet.length<8 || packet.length>88 ||
      packet.length%8 || [...packet].some(bit=>bit!==0 && bit!==1))
    throw Error('expected one to eleven octets of raw packet bits in wire order');
  return [0,0,0,0,0,0,0,1,...packet];
}

function rows(packet) {
  const bits=raw(packet);
  const tx=[];
  for (let i=0;i<bits.length;i+=4) {
    let word=0x55;
    for (let j=0;j<4;j++) word |= bits[i+j] << (2*j+1);
    tx.push(word);
  }
  tx.push(0);
  return tx;
}

function build(dir) {
  const result={};
  for (const [role,source] of [['serializer',serializer()],['feeder',feeder()],['receiver',receiver()]]) {
    const {words}=compact(source);
    result[role]=words;
    if (dir) {
      const stem=path.join(dir,role);
      emit(stem,words);
      fs.writeFileSync(stem+'.ev',source);
    }
  }
  return result;
}

if (require.main===module) {
  const dir=process.argv[2] || path.resolve(__dirname,'../../../out/usb-live');
  const images=build(dir);
  const examples={in112ep4:token(112,4),dataFF:data([255]),full:data(Array(8).fill(255))};
  for (const [name,packet] of Object.entries(examples))
    fs.writeFileSync(path.join(dir,name+'.rows'),Buffer.from(rows(packet)));
  console.log('Serializer',images.serializer.length,'words, feeder',images.feeder.length,
    'words, receiver',images.receiver.length,'words in',dir);
}
module.exports={build,rows,raw,serializer,feeder,receiver};
