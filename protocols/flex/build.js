'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Return .ev source so existing build, compact and check commands work as usual.
function jtag(user = 1) {
  const opcode = [0x02, 0x03, 0x22, 0x23][user - 1];
  if (!Number.isInteger(user) || opcode === undefined) throw RangeError('USER number must be 1..4');
  const lines = [
    '; Single TAP, USER' + user + ', six-bit IR, eight-bit read/write DR',
    '; P0 TDI, P1 TCK, P2 TMS, P3 TDO. TCK = 5 MHz at 60 MHz.',
  ];
  function clock(tms, tdi = 0) {
    const v = 4 * tms + tdi;
    lines.push('step 6 ' + v + ' 7', 'step 6 ' + (v | 2) + ' 7');
  }
  function pathTo(tms) {
    for (const bit of tms) clock(Number(bit));
  }
  function data(tms) {
    lines.push('step 6 ' + (4 * tms) + ' 7 lsb',
      'step 6 ' + (4 * tms + 2) + ' 7 lsb 1 p3');
  }
  lines.push('; Five reset clocks, then Idle', '.times 5');
  clock(1);
  lines.push('.end');
  clock(0);
  lines.push('; Select DR, Select IR, Capture IR, Shift IR');
  pathTo('1100');
  lines.push('; Shift instruction LSB first, exit on bit 5');
  for (let i = 0; i < 6; i++) clock(Number(i === 5), (opcode >> i) & 1);
  lines.push('; Update IR, Idle, Select DR, Capture DR, Shift DR');
  pathTo('10100');
  lines.push('; Shift TX into TDI and sample TDO on rising TCK', '.times 7');
  data(0);
  lines.push('.end', '; Last bit enters Exit1 DR');
  data(1);
  lines.push('; Update DR, Idle, park TCK low');
  pathTo('10');
  lines.push('step 6 0 7', 'halt');
  return lines.join('\n') + '\n';
}

function byte(x) {
  if (!Number.isInteger(x) || x < 0 || x > 255) throw RangeError('expected byte 0..255');
  return x;
}

// The engine appends each sample at RX[0]. Recover the peer's LSB-first byte.
function decodeTdo(raw) {
  let result = 0;
  for (let x = byte(raw), i = 0; i < 8; i++, x >>= 1) result = (result << 1) | (x & 1);
  return result;
}

function ws2812(red = 0x26, blue = 0xc9) {
  const reset = ['.times 36', 'step 512 0 1', '.end'];
  const lines = [
    '; WS2812B-V5/W, P0 DIN, one pixel at 60 MHz',
    '; Reset low for 307.2 us before sending GRB, MSB first',
    ...reset,
    '; Green = runtime TX. Hold high 18 ticks, extend by 20 if TX[7] is set.',
    '.times 8', 'step 18 1 1', 'step 20 0 1 msb 1', 'step 37 0 1', '.end',
  ];
  for (const [channel, value] of [['Red', byte(red)], ['Blue', byte(blue)]]) {
    lines.push('; ' + channel + ' = ' + value);
    for (let mask = 128; mask; mask >>= 1) {
      const high = value & mask ? 38 : 18;
      lines.push('step ' + high + ' 1 1', 'step ' + (75 - high) + ' 0 1');
    }
  }
  lines.push('; Latch frame and remain low', ...reset, 'halt');
  return lines.join('\n') + '\n';
}

module.exports = { jtag, decodeTdo, ws2812 };
if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, 'jtag.ev'), jtag());
  fs.writeFileSync(path.join(__dirname, 'ws2812.ev'), ws2812());
}
