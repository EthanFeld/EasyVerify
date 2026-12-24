'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { compact } = require('../../ev');
const { simulate } = require('../../lib/sim');
const cosim = require('../../test/cosim');
const { jtag, decodeTdo, ws2812 } = require('./build');
const { tap, pixel } = require('./peers');

const rtl = process.argv.includes('--rtl');
const report = { node: process.version, nominalHz: 60000000, images: {}, software: {
  jtag: 0, ws2812: 0, cycles: 0, negativeControls: 0,
} };
const vectors = [];
function image(name, source, file) {
  if (file) assert.equal(fs.readFileSync(path.join(__dirname, file), 'utf8').replaceAll('\r\n', '\n'),
    source, 'regenerate ' + file + ' with node build.js');
  const { words, input } = compact(source);
  report.images[name] = { expanded: input.length, compact: words.length };
  return words;
}
function record(protocol, name, words, tx, trace, include) {
  assert.equal(trace.fault, false);
  report.software[protocol]++;
  report.software.cycles += trace.cycles;
  if (rtl && include) vectors.push({ name, words, tx, ...trace });
}

for (const [index, opcode] of [2, 3, 34, 35].entries()) {
  const name = 'USER' + (index + 1);
  const words = image(name, jtag(index + 1), index ? null : 'jtag.ev');
  for (let tx = 0; tx < 256; tx++) {
    const response = (tx * 173 + 41 + index * 7) & 255;
    // This firmware never branches on TDO. First observe the drive waveform,
    // then feed the peer's output back and verify the schedule did not change.
    const drive = simulate(words, tx);
    const { pins, rx } = tap(drive, tx, response, opcode, tx & 15, index + 1);
    const trace = simulate(words, tx, t => pins[t]);
    assert.deepEqual(trace.value, drive.value);
    assert.deepEqual(trace.oe, drive.oe);
    assert.deepEqual(trace.rx, rx);
    assert.equal(decodeTdo(trace.rx.at(-1)), response);
    record('jtag', name, words, tx, trace, true);
  }
  if (index === 0) {
    const trace = simulate(words, 0x7f);
    const late = tap(trace, 0x7f, 0x55, opcode, 0, 5);
    assert.notDeepEqual(simulate(words, 0x7f, t => late.pins[t]).rx, late.rx);
    assert.throws(() => tap(trace, 0x7f, 0, 3, 0, 1), /wrong IR/);
    assert.throws(() => tap(trace, 0xff, 0, opcode, 0, 1), /wrong DR/);
    report.software.negativeControls += 3;
  }
}

for (const [r, b] of [[38, 201], [0, 0], [255, 255], [0x55, 0xaa]]) {
  const name = 'WS2812 R=' + r + ' B=' + b;
  const words = image(name, ws2812(r, b), r === 38 ? 'ws2812.ev' : null);
  for (let tx = 0; tx < 256; tx++) {
    const trace = simulate(words, tx, t => (t & 14) | (tx & 1));
    pixel(trace, tx, r, b);
    record('ws2812', name, words, tx, trace, [0, 0x55, 0xaa, 255].includes(tx));
    if (r === 38 && tx === 0) {
      const broken = { ...trace, value: trace.value.slice() };
      broken.value[broken.value.indexOf(1) + 1] = 0;
      assert.throws(() => pixel(broken, tx, r, b), /invalid high pulse/);
      assert.throws(() => pixel(trace, r, tx, b), /pixel GRB/);
      assert.throws(() => pixel({ ...trace, cycles: trace.cycles - 3000 }, tx, r, b), /latch low/);
      report.software.negativeControls += 3;
    }
  }
}
if (rtl) report.icarus = { ...cosim(vectors), jtag: report.software.jtag,
  ws2812: vectors.length - report.software.jtag };
const json = JSON.stringify(report, null, 2) + '\n';
if (process.argv.includes('--save')) {
  assert.ok(rtl, 'saving requires --rtl');
  fs.writeFileSync(path.join(__dirname, 'results.json'), json);
}
process.stdout.write(json);
