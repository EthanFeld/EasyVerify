'use strict';

// Builders return assembly for the stock EasyVerify toolchain. No changes
// to the machine or loader are needed to switch formats or clock rates.
const CLOCK_HZ = 60_000_000;
const SYNC = 2;

function inRange(n, lo, hi, key) {
  if (!Number.isInteger(n) || n < lo || n > hi)
    throw RangeError(`${key} must be an integer from ${lo} to ${hi}`);
  return n;
}

function spi({mode = 0, halfTicks = 6} = {}) {
  inRange(mode, 0, 3, 'mode');
  const h = inRange(halfTicks, 3, 512, 'halfTicks');
  const idle = mode & 2, active = idle ^ 2;
  const phase = mode & 1;
  const launch = phase ? active : idle;
  const sample = launch ^ 2;
  const guard = `step ${h} ${idle | 4} 7`;
  const selected = `step ${h} ${idle} 7`;
  return [
    `; SPI mode ${mode}, MSB first, ${h} clocks per half-period at 60 MHz`,
    '; P0 MOSI, P1 SCLK, P2 /CS, P3 MISO',
    guard,
    // With CPHA=0 the first launch is /CS falling, so add the
    // remaining trailing edge at the end instead of a preamble.
    ...(phase ? [selected] : []),
    '.times 8',
    `  step ${h} ${launch} 7 msb`,
    `  step ${SYNC} ${sample} 7 msb`,
    `  step ${h - SYNC} ${sample} 7 msb 1 p3`,
    '.end',
    ...(!phase ? [selected] : []),
    guard,
    'halt', ''
  ].join('\n');
}

function bitTicks(baud) {
  return Math.round(CLOCK_HZ / inRange(baud, 9600, 1_000_000, 'baud'));
}

// Split long holds around the 512-clock STEP limit. Sample only on entry,
// rotate only on the final chunk. A single hardware repeat cannot nest.
function hold(ticks, drive, {rotate = false, sample = false} = {}) {
  const lines = [];
  for (let left = ticks; left > 0; left -= 512) {
    const action = sample && left === ticks ? ' 0 p1' : rotate && left <= 512 ? ' 1' : '';
    lines.push(`step ${Math.min(left, 512)} ${drive}${action}`);
  }
  return lines;
}

function uartTx({baud = 115200} = {}) {
  const n = bitTicks(baud);
  return [
    `; 8N1 TX on P0, target ${baud} baud, ${n} clocks/bit at 60 MHz`,
    '; Mark, start, eight data bits LSB first, stop',
    ...hold(n, '1 1'),
    ...hold(n, '0 1'),
    '.times 8',
    ...hold(n, '0 1 lsb', {rotate: true}).map(line => '  ' + line),
    '.end',
    ...hold(n, '1 1'),
    'halt', ''
  ].join('\n');
}

function uartRx({baud = 115200, timeout = 65536} = {}) {
  const n = bitTicks(baud);
  inRange(timeout, 1, 65536, 'timeout');
  return [
    `; 8N1 RX on P1, target ${baud} baud, ${n} clocks/bit at 60 MHz`,
    '; Arm on mark, then detect space. Both waits use synchronized P1.',
    `wait 1 1 ${timeout}`,
    `wait 1 0 ${timeout}`,
    '; Verify start center. Each successful WAIT itself takes one clock.',
    ...hold(Math.floor(n / 2) - 1, '0 0'),
    'wait 1 0 1',
    ...hold(n - 1, '0 0'),
    '; Sample eight LSB-first bits. Reverse the RX byte on the host.',
    '.times 8',
    ...hold(n, '0 0 lit', {sample: true}).map(line => '  ' + line),
    '.end',
    '; Stop center must be high. A low level raises the WAIT fault.',
    'wait 1 1 1',
    'halt', ''
  ].join('\n');
}

function decodeRx(raw) {
  inRange(raw, 0, 255, 'raw');
  let byte = 0;
  for (let i = 0; i < 8; i++) byte = (byte << 1) | ((raw >>> i) & 1);
  return byte;
}

function examples() {
  const files = {};
  for (const mode of [0, 1, 2, 3]) files[`spi-mode${mode}.ev`] = spi({mode});
  for (const baud of [9600, 115200]) {
    files[`uart-tx-${baud}.ev`] = uartTx({baud});
    files[`uart-rx-${baud}.ev`] = uartRx({baud});
  }
  return files;
}

module.exports = {spi, uartTx, uartRx, decodeRx, examples};

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const [file, source] of Object.entries(examples()))
    fs.writeFileSync(path.join(__dirname, file), source);
}
