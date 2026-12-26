'use strict';

const lsb = (value, width = 8) =>
  Array.from({length: width}, (_, i) => (value >>> i) & 1);
const msb = (value, width) => lsb(value, width).reverse();
const parity = bits => bits.reduce((p, bit) => p ^ bit, 0);

// A TX field occupies eight consecutive bit slots. Each slot reads the
// current MSB in both clock phases and rotates only in the second phase.
const payload = Array(8).fill('tx');

function solve(id, x) {
  const code = [];
  let tx = x ?? 0;
  function step(ticks, value, enable = 1, mode = 'lit', rotate = 0, sample = '-') {
    code.push(['step', ticks, value, enable, mode, rotate, sample].join(' '));
  }
  function wait(pin, level) {
    code.push(['wait', pin, level, 512].join(' '));
  }
  function hold(ticks, value) {
    while (ticks > 0) {
      const span = Math.min(ticks, 512);
      step(span, value);
      ticks -= span;
    }
  }
  function pulse(high, low) {
    hold(high, 1);
    hold(low, 0);
  }

  // For pulse-width encoding, only the middle interval depends on the bit.
  function widthCoded(bits, short, long, period) {
    for (const bit of bits) {
      step(short, 1);
      if (bit === 'tx') step(long - short, 0, 1, 'msb', 1);
      else step(long - short, bit);
      step(period - long, 0);
    }
  }
  function clock(bits, half, enable = 7, base = 0, highFirst = false) {
    for (const bit of bits) {
      const mode = bit === 'tx' ? 'msb' : 'lit';
      const value = base | (bit === 'tx' ? 0 : bit);
      step(half, value | (highFirst ? 2 : 0), enable, mode);
      step(half, value | (highFirst ? 0 : 2), enable, mode, +(bit === 'tx'));
    }
  }
  function openDrain(bytes) {
    // P1:P0 = SCL:SDA. Only output enables change, both latches stay low.
    const state = levels => step(5, 0, 3 ^ levels);
    state(3);
    state(2);
    for (const bits of bytes) {
      for (const bit of bits) {
        if (bit === 'tx') {
          step(5, 0, 2, 'od');
          step(5, 0, 0, 'od', 1);
        } else {
          state(bit);
          state(2 | bit);
        }
      }
      state(1); // released data for ACK
      state(3);
    }
    state(0);
    state(2);
    state(3);
  }
  // Sample on the final STEP of each low phase. The input synchronizer
  // presents the pin level from two ticks earlier.
  function readClocks(half, low, enable, pin = 'p0') {
    for (let i = 0; i < 8; i++) {
      step(half - 1, low, enable);
      step(1, low, enable, 'lit', 0, pin);
      step(half, low | 2, enable);
    }
  }
  function listen(first, second) {
    for (let i = 0; i < 8; i++) {
      wait(1, first);
      wait(1, second);
      step(1, 0, 0, 'lit', 0, 'p0');
    }
  }

  switch (id) {
    case 'nec':
      pulse(900, 450);
      for (const byte of [0, 0xff, x, ~x])
        for (const bit of lsb(byte)) pulse(56, bit ? 169 : 56);
      pulse(56, 20);
      break;
    case 'sirc':
      pulse(240, 60);
      for (const bit of [...lsb(x, 7), ...lsb(0x12, 5)]) pulse(bit ? 120 : 60, 60);
      break;
    case 'jvc':
      pulse(840, 420);
      for (const bit of [...lsb(0x37), ...lsb(x)]) pulse(53, bit ? 158 : 53);
      pulse(53, 20);
      break;
    case 'ev1527':
      pulse(30, 930);
      widthCoded([...msb(0x4b31, 16), ...payload], 30, 90, 120);
      break;
    case 'ppm': {
      const spacings = [100, 150, 100 + x % 101, 200];
      let remaining = 2000;
      for (const spacing of spacings) {
        pulse(30, spacing - 30);
        remaining -= spacing;
      }
      pulse(30, remaining - 30);
      break;
    }
    case 'oneshot125':
      pulse(1000 + Math.floor(1000 * x / 255), 2000);
      break;
    case 'sk6812':
      widthCoded([...msb(0x0011, 16), ...payload, ...msb(0)], 18, 36, 75);
      hold(4800, 0);
      break;
    case 'tm1637':
      openDrain([lsb(0x40 | (x & 4))]);
      break;
    case 'hc595':
      clock([...msb(0x96), ...payload], 5);
      for (const latch of [0, 4, 0]) step(5, latch, 7);
      break;
    case 'max7219':
      clock([...msb(3), ...payload], 8);
      step(8, 0, 7);
      step(8, 4, 7);
      break;
    case 'mcp4921':
      clock([...msb(3, 4), ...payload, ...msb(0, 4)], 10, 15, 8);
      for (const ldac of [8, 0, 8]) step(20, 4 | ldac, 15);
      break;
    case 'ad9833':
      clock([...msb(12, 4), ...payload, ...msb(0, 4)], 10, 7, 0, true);
      step(10, 6, 7);
      break;
    case 'tlc5940':
      clock([...payload, ...msb(0, 4)], 5, 15, 8);
      step(5, 12, 15);
      step(5, 8, 15);
      break;
    case 'p9813': {
      const green = 0x5a, red = 0xc3;
      const top = byte => (~byte >>> 6) & 3;
      const flag = 0xc0 | (top(x) << 4) | (top(green) << 2) | top(red);
      clock([...msb(flag), ...payload, ...msb(green), ...msb(red)], 6, 3);
      step(6, 0, 3);
      break;
    }
    case 'dualspi':
      for (const shift of [6, 4, 2, 0]) {
        const pair = (x >>> shift) & 3;
        step(10, pair, 15);
        step(10, pair | 4, 15);
      }
      step(10, 8, 15);
      break;
    case 'pcf8574':
      openDrain([msb(0x40), payload]);
      break;
    case 'dac0832':
      for (const strobe of [3, 2, 3, 1, 3]) step(2, (strobe << 2) | (x & 3), 15);
      break;
    case 'irda':
      tx = x ^ 0xff;
      pulse(30, 130);
      for (let i = 0; i < 8; i++) {
        step(30, 0, 1, 'lsb', 1);
        step(130, 0);
      }
      step(160, 0);
      break;
    case 'arinc429': {
      const bits = lsb(0x60000053 | (x << 10), 31);
      for (const bit of [...bits, 1 ^ parity(bits)]) {
        step(5, bit ? 1 : 2, 3);
        step(5, 0, 3);
      }
      step(40, 0, 3);
      break;
    }
    case 'hd44780':
      for (const pair of [(x >>> 4) & 3, x & 3])
        for (const e of [0, 4, 0]) step(1, 8 | e | pair, 15);
      break;
    case 'uart9':
      step(60, 0);
      for (let i = 0; i < 8; i++) step(60, 0, 1, 'lsb', 1);
      step(120, 1); // address bit and stop
      break;
    case 'sdi12':
      tx = ((x & 127) | (parity(lsb(x, 7)) << 7)) ^ 0xff;
      step(100, 1);
      for (let i = 0; i < 8; i++) step(100, 0, 1, 'lsb', 1);
      step(100, 0);
      break;
    case 'hc165':
      step(20, 0, 6);
      step(20, 4, 6);
      readClocks(20, 4, 6);
      step(20, 4, 6);
      break;
    case 'nes':
      step(12, 4, 6);
      step(6, 0, 6);
      readClocks(6, 0, 6);
      step(6, 0, 6);
      break;
    case 'mcp3008':
      clock(msb(0b1100000, 7), 10); // six command bits and a null cell
      readClocks(10, 0, 7, 'p3');
      clock([0, 0], 10);
      step(10, 4, 7);
      break;
    case 'ds1302':
      clock(lsb(0x81), 10, 7, 4);
      readClocks(10, 4, 6);
      step(10, 0, 6);
      break;
    case 'dht11':
      for (let i = 0; i < 8; i++) {
        wait(0, 0);
        wait(0, 1);
        step(44, 0, 0);
        step(1, 0, 0, 'lit', 0, 'p0'); // pin at rising edge + 45
      }
      wait(0, 0); // require the final falling edge
      break;
    case 'psx':
      listen(0, 1);
      break;
    case 'ssi':
      wait(1, 0); // latch position
      listen(1, 0);
      break;
    case 'i2cack':
      wait(0, 0); // START
      listen(0, 1);
      wait(1, 0);
      step(1, 0, 1);
      wait(1, 1);
      wait(1, 0);
      step(1, 0, 0);
      break;
    default:
      throw Error('unknown protocol ' + id);
  }
  return {source: code.concat('halt', '').join('\n'), tx};
}

module.exports = {solve};
