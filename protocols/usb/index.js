'use strict';

// Compile both ends of a *fixed* low-speed IN transaction. Every transmitted
// symbol is a two-wire STEP. Every expected symbol is checked by the engine.
// P0 = D+, P1 = D-. At low speed J is idle (D- high).
const J = 2, K = 1, SE0 = 0, BIT = 40;
const IN = 0x69, NAK = 0x5a, DATA0 = 0xc3, ACK = 0xd2;

function bits(n, width) {
  return Array.from({length:width}, (_, i) => (n >>> i) & 1);
}

// Right-shifting register. USB sends low bits first, including the
// complemented remainder when expressed in this reflected convention.
function crc(input, width, polynomial) {
  const mask = (1 << width) - 1;
  let shift = mask;
  for (const bit of input)
    shift = (shift >>> 1) ^ ((shift ^ bit) & 1 ? polynomial : 0);
  return bits(shift ^ mask, width);
}

function token(address, endpoint) {
  if (!Number.isInteger(address) || address < 0 || address > 127 ||
      !Number.isInteger(endpoint) || endpoint < 0 || endpoint > 15)
    throw Error('Expected 7-bit address and 4-bit endpoint');
  const field = bits(address, 7).concat(bits(endpoint, 4));
  return [...bits(IN, 8), ...field, ...crc(field, 5, 0x14)];
}

function data(payload) {
  if (!Array.isArray(payload) || payload.length > 8 ||
      payload.some(b => !Number.isInteger(b) || b < 0 || b > 255))
    throw Error('Expected up to eight low-speed data bytes');
  const field = payload.flatMap(b => bits(b, 8));
  return [...bits(DATA0, 8), ...field, ...crc(field, 16, 0xa001)];
}

function encode(packet) {
  let line = J, ones = 0;
  const cells = [];
  for (const bit of [...bits(0x80, 8), ...packet]) {
    if (!bit) { line ^= 3; ones = 0; }
    cells.push(line);
    if (bit && ++ones === 6) {
      line ^= 3;
      cells.push(line);
      ones = 0;
    }
  }
  return [...cells, SE0, SE0, J];
}

function transmit(packet) {
  return [...encode(packet).map(state => 'step ' + BIT + ' ' + state + ' 3'),
          'step 1 0 0']; // release after the EOP's one driven J
}

function receive(packet) {
  const lines = ['wait 0 1 2048', 'step 19 0 0']; // first K, then center
  for (const state of encode(packet).slice(0, -1)) {
    // One-clock WAITs compare both rails on adjacent clocks. Either
    // mismatch faults and releases the pins before the next transmit.
    lines.push('wait 0 ' + (state & 1) + ' 1', 'wait 1 ' + (state >> 1) + ' 1',
               'step ' + (BIT - 2) + ' 0 0');
  }
  lines.push('wait 0 0 1', 'wait 1 1 1'); // J after two SE0 cells
  return lines;
}

function transaction(address, endpoint, payload) {
  const request = token(address, endpoint);
  const reply = payload === undefined ? bits(NAK, 8) : data(payload);
  const ack = bits(ACK, 8);
  const gap = 'step 138 0 0'; // 4 bit times from estimated SE0 -> J to SOP
  const device = [...receive(request), gap, ...transmit(reply), 'halt'];
  const host = [...transmit(request), ...receive(reply)];
  if (payload !== undefined) host.push(gap, ...transmit(ack));
  host.push('halt');
  return {device:device.join('\n')+'\n', host:host.join('\n')+'\n'};
}

module.exports = {transaction, token, data, encode};

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  const {compact, emit} = require('../../ev');
  const dir = process.argv[2];
  if (!dir) throw Error('Usage: node protocols/usb/index.js output-directory');
  fs.mkdirSync(dir, {recursive:true});
  for (const [name, pair] of [['nak', transaction(112, 4)], ['data0', transaction(109, 1, [255])]]) {
    for (const [side, source] of Object.entries(pair)) {
      const stem = path.join(dir, name + '-' + side);
      const {words} = compact(source);
      emit(stem, words);
      fs.writeFileSync(stem + '.ev', source);
      console.log(stem + ' ' + words.length + ' words');
    }
  }
}
