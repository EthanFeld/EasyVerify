'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {compact} = require('../../ev');
const {simulate} = require('../../lib/sim');
const cosim = require('../../test/cosim');
const {spi, uartTx, uartRx, decodeRx, examples} = require('./index');
const {spiPeer, uartReceiver, uartSender} = require('./peers');

const rtl = process.argv.includes('--rtl');
const vectors = [];
const results = {clockHz: 60000000, programs: {}, cases: 0, cycles: 0};
for (const [name, source] of Object.entries(examples()))
  assert.equal(fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\r\n/g, '\n'), source, name);

function compile(name, source) {
  const {input, words} = compact(source); // detailed and numeric checkers
  const row = results.programs[name] = {
    expanded: input.length, compact: words.length, cases: 0, faults: 0
  };
  return (tx, test, includeRTL = false) => {
    const tr = test(read => simulate(words, tx, read));
    if (rtl && includeRTL) vectors.push({name, words, tx, ...tr});
    row.cases++;
    row.faults += Number(tr.fault);
    results.cases++;
    results.cycles += tr.cycles;
    return tr;
  };
}

for (const mode of [0, 1, 2, 3]) {
  for (const halfTicks of [3, 6, 30, 512]) {
    const run = compile('spi-' + mode + '-' + halfTicks, spi({mode, halfTicks}));
    const bytes = halfTicks === 6 ? Array.from({length: 256}, (_, i) => i) : [0, 85, 170, 255];
    for (const tx of bytes) {
      const reply = (tx * 197 + 23) & 255; // permutation, independent of MOSI
      run(tx, r => spiPeer(r, mode, halfTicks, tx, reply, false), true);
    }
    run(0xa5, r => spiPeer(r, mode, halfTicks, 0xa5, 0x96, true), true);
  }
}

for (const baud of [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1000000]) {
  const tx = compile('tx-' + baud, uartTx({baud}));
  const rx = compile('rx-' + baud, uartRx({baud}));
  const example = baud === 9600 || baud === 115200;
  const send = (byte, opts, includeRTL) => rx(0, r => {
    const tr = uartSender(r, baud, byte, opts);
    if (!tr.fault) assert.equal(decodeRx(tr.rx.at(-1)), byte);
    return tr;
  }, includeRTL);
  for (let byte = 0; byte < 256; byte++) {
    const includeRTL = example && byte === 0x96;
    tx(byte, r => uartReceiver(r, baud, byte), includeRTL);
    send(byte, {start: 1 + byte % 37}, includeRTL);
  }
  send(0xb1, {stop: 0}, example);
  send(0, {glitch: true}, example);
  send(0x65, {probe: true}, example);
  for (const drift of [-0.02, 0.02])
    for (const byte of [0, 85, 170, 255]) send(byte, {drift}, false);
}

const wait = compile('rx-short-timeout', uartRx({timeout: 16}));
for (const level of [0, 2]) wait(0, run => {
  const tr = run(() => level);
  assert.equal(tr.fault, true);
  assert.equal(tr.cycles, level ? 17 : 16);
  assert.ok(tr.oe.every(x => x === 0));
  assert.ok(tr.rx.every(x => x === 0));
  return tr;
}, true);
// Both inclusive wait limits met. First visible mark at tick 15, start at 31.
wait(0, run => uartSender(run, 115200, 0xe1, {mark: 13, start: 29}), true);

for (const bad of [
  () => spi({mode: 4}), () => spi({halfTicks: 2}), () => spi({halfTicks: 513}),
  () => uartTx({baud: 0}), () => uartRx({baud: 9600.1}), () => decodeRx(256),
  () => uartRx({timeout: 0}), () => uartRx({timeout: 65537})
]) assert.throws(bad, RangeError);
if (rtl) results.rtl = cosim(vectors);
if (process.argv.includes('--save')) {
  assert.ok(rtl, 'Use --rtl with --save to retain RTL evidence');
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(results, null, 2) + '\n');
}
console.log('PASS serial', Object.keys(results.programs).length, 'images,',
  results.cases, 'peer cases,', results.cycles, 'clocks. RTL', results.rtl ?? 'skipped');

