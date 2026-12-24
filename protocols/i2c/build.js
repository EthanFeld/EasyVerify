'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { assemble, branch, split } = require('../../lib/isa');
const { optimize } = require('../../lib/optimizer');
const { check } = require('../../lib/check');

// Extended source length only. Assemble and validate one straight-line region
// at a time, then link forward ACK branches to the single terminal nack block.
function compile(source) {
  const words = [], patches = [];
  let nack, lines = [];
  function flush() {
    if (!lines.length) return;
    const ends = lines.at(-1) === 'halt';
    const input = assemble([...lines, ...(ends ? [] : ['halt'])].join('\n'));
    const output = optimize(input).words;
    check(input, output);
    words.push(...(ends ? output : output.slice(0, -1)));
    lines = [];
  }
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim().replace(/\s+/g, ' ');
    if (!line) continue;
    if (line === 'branch 0 1 nack') {
      flush();
      patches.push(words.length);
      words.push(0);
    } else if (line === 'nack:') {
      if (nack !== undefined) throw Error('duplicate nack label');
      flush();
      nack = words.length;
    } else {
      if (/^branch\b|:$/.test(line)) throw Error('expected branch 0 1 nack or nack:');
      lines.push(line);
    }
  }
  flush();
  if (words.length > 64) throw Error('image needs ' + words.length + ' words');
  for (const pc of patches) {
    if (!(nack > pc)) throw Error('missing forward nack label');
    words[pc] = branch(0, 1, nack);
  }
  split(words);
  return words;
}

// P0 = SDA, P1 = SCL. Never drive a one. Hold SDA across the falling
// SCL edge, then change it 20 clocks into the low phase.
function build({ mode, khz, address = 0x40, register = 0, timeout = 6000 }) {
  if (!['write','read','combined'].includes(mode) || ![100,400].includes(khz))
    throw RangeError('choose write, read or combined at 100 or 400 kHz');
  if (!Number.isInteger(address) || address < 8 || address > 0x77 ||
      !Number.isInteger(register) || register < 0 || register > 255 ||
      !Number.isInteger(timeout) || timeout < 3 || timeout > 65536)
    throw RangeError('invalid address, register or timeout');
  const [low, high, buf] = khz === 100 ? [316, 284, 320] : [90, 60, 100];
  const hold = 20;
  const src = [
    '; 60 MHz nominal, ' + khz + ' kHz I2C ' + mode + '. Compile with build.js.',
    '; P0 SDA, P1 SCL, external pull-ups. Use a free single-controller bus.',
    '; TX = ' + (mode === 'write' ? 'data byte' :
      mode === 'read' ? '(7-bit address << 1) | 1' : '7-bit address << 1'),
    '; START',
    'wait 1 1 ' + timeout, 'wait 0 1 ' + timeout, 'step ' + buf + ' 0 0'
  ];
  function drive(ticks, enable, option = '') {
    src.push('step ' + ticks + ' 0 ' + enable + option);
  }
  function rise(sda, dynamic, duration, sample = false) {
    drive(1, sda, dynamic);
    src.push('wait 1 1 ' + timeout);
    // The two-flop synchronizer observes the release on the third tick.
    drive(duration - 4, sda, sample ? ' lit 0 p0' : dynamic);
  }
  function start() {
    drive(high, 1);
    drive(hold, 3);
  }
  function transmit(bit, count) {
    const od = bit === 'tx' ? ' od' : '';
    const mask = bit === 0 ? 1 : 0;
    if (count > 1) src.push('.times ' + count);
    drive(low - hold, mask | 2, od);
    rise(mask, od, high);
    drive(hold, mask | 2, od ? ' od 1' : '');
    if (count > 1) src.push('.end');
  }
  function literal(byte) {
    const bits = byte.toString(2).padStart(8, '0');
    src.push('; Send 0x' + byte.toString(16).padStart(2, '0'));
    for (const run of bits.match(/0+|1+/g)) transmit(+run[0], run.length);
  }
  function ack(next, withReadBit = false) {
    src.push('; Release SDA, then check target ACK while SCL is high');
    // A read bit of one and the following ACK both release SDA.
    // Share one loop body, with extra low time on the first of the two.
    if (withReadBit) src.push('.times 2');
    drive(withReadBit ? low : low - hold, 2);
    rise(0, '', high);
    if (withReadBit) src.push('.end');
    src.push('branch 0 1 nack');
    if (next === 'transmit') drive(hold, 2);
  }
  function stop(error) {
    src.push('; STOP');
    if (error) drive(hold, 2);
    drive(low - hold, 3);
    rise(1, '', high);
    drive(buf, 0);
    // On NACK signal fault, even for a read where every RX value is valid.
    if (error) src.push('wait 1 0 1');
    src.push('halt');
  }
  start();
  if (mode === 'write') {
    literal(address << 1);
    ack('transmit');
    src.push('; Send TX');
    transmit('tx', 8);
    ack('transmit');
  } else {
    if (mode === 'combined') {
      src.push('; Address + W');
      transmit('tx', 8);
      if (register === 0) {
        // An asserted ACK is already low. Take over that zero on the fall.
        ack();
        src.push('; Send register 0x00', '.times 8');
        drive(low, 3);
        rise(1, '', high);
        src.push('.end');
        drive(hold, 3);
      } else {
        ack('transmit');
        literal(register);
      }
      ack('transmit');
      src.push('; Repeated START');
      drive(low - hold, 2);
      rise(0, '', buf);
      start();
      src.push('; Same address + R');
      transmit('tx', 7);
    } else {
      src.push('; Address + R');
      transmit('tx', 8);
    }
    ack('receive', mode === 'combined');
    src.push('; Receive one byte, MSB first', '.times 8');
    drive(low, 2);
    rise(0, '', high, true);
    src.push('.end', '; Controller NACK');
    drive(low, 2);
    rise(0, '', high);
    drive(hold, 2);
  }
  stop(false);
  src.push('nack:');
  stop(true);
  return src.join('\n') + '\n';
}

module.exports = { build, compile };
if (require.main === module) {
  for (const khz of [100,400]) for (const mode of ['write','read','combined']) {
    const source = build({mode,khz});
    const name = mode + '-' + khz + '.ev';
    console.log(name, compile(source).length, 'words');
    fs.writeFileSync(path.join(__dirname, name), source);
  }
}
