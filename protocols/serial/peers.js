'use strict';

// Pin-level fixtures only. No assembler, optimizer, simulator or builder here.
// Time t is the wrapper clock edge. Inputs at edge t reach the core at t+2.
const assert = require('node:assert/strict');
const synced = pin => t => pin(t - 2);
const bit = (byte, k) => (byte >>> k) & 1;

// Decode the actual controller's output edges, then use those edges for a
// second run with a responding peripheral. SCLK and MOSI must not depend on RX.
function spiPeer(run, mode, h, tx, reply, probe) {
  const [idle, capture] = [[0, 1], [0, 0], [1, 0], [1, 1]][mode];
  const empty = run(() => 0);
  assert.equal(empty.cycles, 19 * h + 1);
  let lastClock = idle, sent = 0, edges = 0, lastData = 0;
  const samples = [], launches = [];
  for (let t = 0; t < empty.cycles; ++t) {
    const v = empty.value[t], clk = bit(v, 1), data = bit(v, 0);
    const selected = t >= h && t < 18 * h;
    assert.equal(empty.oe[t], 7);
    assert.equal(bit(v, 2), Number(!selected));
    const edge = clk !== lastClock;
    if (!selected) assert.equal(clk, idle);
    if (edge) {
      ++edges;
      assert.equal(t, (edges + 1) * h);
      if (clk === capture) {
        samples.push(t);
        sent = (sent << 1) | data;
      } else launches.push(t);
    }
    if (selected && data !== lastData)
      assert.ok((t === h && idle !== capture) || (edge && clk !== capture), 'MOSI setup');
    lastClock = clk;
    lastData = data;
  }
  assert.equal(edges, 16);
  assert.equal(sent, tx);
  assert.equal(samples.length, 8);
  if (idle !== capture) launches.unshift(h); // /CS preloads bit 7 for CPHA 0.
  const pins = new Uint8Array(empty.cycles);
  const expected = new Uint8Array(empty.cycles);
  for (let k = 0; k < 8; ++k) {
    const value = bit(reply, 7 - k) << 3;
    assert.equal(samples[k] - launches[k], h);
    // A normal reply settles one tick before capture. A diagnostic pulse is
    // correct only at the exact capture tick, to expose any sample skew.
    if (probe) pins.fill(value ^ 8, launches[k], launches[k] + 2 * h);
    else pins.fill(value, samples[k] - 1, launches[k] + 2 * h);
    pins[samples[k]] = value;
    expected.fill(reply >>> (7 - k), samples[k] + 2);
  }
  const tr = run(synced(t => (pins[t] || 0) | (t & 7)));
  assert.deepEqual(tr.value, empty.value);
  assert.deepEqual(tr.oe, empty.oe);
  assert.deepEqual(tr.rx, expected);
  assert.equal(tr.fault, false);
  return tr;
}

function uartReceiver(run, baud, byte) {
  const tr = run(t => t & 15);
  const frame = 1 | (byte << 2) | (1 << 10);
  const width = Math.round(60e6 / baud);
  assert.equal(tr.fault, false);
  assert.equal(tr.cycles, 11 * width + 1);
  for (let t = 0; t < tr.cycles; t++) {
    const value = bit(frame, Math.min(10, Math.floor(t / width)));
    if (tr.oe[t] !== 1 || tr.value[t] !== value || tr.rx[t] !== 0)
      assert.fail('bad UART TX at tick ' + t);
  }
  // An independently clocked receiver samples with a fractional period.
  let got = 0;
  for (let k = 0; k < 8; k++)
    got |= tr.value[width + Math.round((1.5 + k) * 60e6 / baud)] << k;
  assert.equal(got, byte);
  return tr;
}

function uartSender(run, baud, byte, {
  start = 12, drift = 0, stop = 1, probe = false, glitch = false, mark = -2
} = {}) {
  const ticks = Math.round(60e6 / baud);
  const center = start + Math.floor(ticks / 2);
  const stopCenter = center + 9 * ticks;
  const frame = (stop << 9) | (byte << 1);
  function pin(t) {
    if (t < start) return t < mark ? 0 : 2;
    if (glitch) return t < start + ticks / 4 ? 0 : 2;
    if (probe) {
      if (t === start) return 0; // Give WAIT the actual falling edge.
      const slot = Math.floor((t - start) / ticks);
      return 2 * (bit(frame, slot) ^ Number(t !== center + slot * ticks));
    }
    const slot = Math.floor((t - start) * baud * (1 + drift) / 60e6);
    return slot > 9 ? 2 : 2 * bit(frame, slot);
  }
  const tr = run(synced(t => pin(t) | (t & 13)));
  const fault = glitch || !stop;
  assert.equal(tr.fault, fault);
  assert.equal(tr.cycles, (glitch ? center : stopCenter) + 3 + Number(!fault));
  assert.ok(tr.oe.every(v => !v), 'RX must never drive the bus');
  let raw = 0;
  const expected = new Uint8Array(tr.cycles);
  if (!glitch) {
    for (let i = 0; i < 8; ++i) {
      raw = (raw << 1) | bit(byte, i);
      expected.fill(raw, center + (i + 1) * ticks + 2);
    }
  }
  assert.deepEqual(tr.rx, expected);
  return tr;
}

module.exports = {spiPeer, uartReceiver, uartSender};

