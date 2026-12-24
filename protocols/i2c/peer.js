'use strict';
// Independent bus model. No ISA decoder, assembler, simulator or builder.
// One slot runs from a falling edge through the next SCL high interval.
const assert = require('node:assert/strict');

function exchange({ mode, address, data, response, nack = 0 }) {
  const slots = [];
  let ack = 0;
  function byte(value, owner) {
    for (let i = 7; i >= 0; --i)
      slots.push({ owner, bit: (value >> i) & 1 });
  }
  function send(value) {
    byte(value, 'controller');
    const reject = ++ack === nack;
    slots.push({ owner: 'target', bit: Number(reject), ack });
    return !reject;
  }
  function read() {
    if (!send(address * 2 + 1)) return;
    byte(response, 'target');
    slots.push({ owner: 'controller', bit: 1, last: true });
  }
  if (mode === 'read') read();
  else if (send(address * 2) && send(data) && mode === 'combined') {
    slots.push({ owner: 'controller', bit: 1, edge: 'restart' });
    read();
  }
  slots.push({ owner: 'controller', bit: 0, edge: 'stop' });
  return slots;
}

// The target reacts only to SCL edges, maintaining its previous SDA for
// 24 clocks on a falling edge. Stretch from the controller's release.
function bus(trace, slots, options) {
  const wires = new Uint8Array(trace.cycles);
  let slot = -1, fall = -1, targetLow = false, until = -1, previous = 0;
  for (let t = 0; t < trace.cycles; t++) {
    const oe = trace.oe[t];
    if ((oe & 2) && !(previous & 2)) {
      slot++;
      fall = t;
    }
    if (slot >= 0 && t === fall + 24)
      targetLow = slots[slot]?.owner === 'target' && !slots[slot].bit;
    if (!(oe & 2) && (previous & 2))
      until = t + (options.stretch?.[slot] ?? 0);
    const pulledLow = oe | Number(targetLow) | (t < until ? 2 : 0) | (options.busy || 0);
    wires[t] = 15 & ~pulledLow;
    previous = oe;
  }
  return wires;
}

// The existing interpreter accepts precomputed input samples. Iterate the
// causal feedback until every input is the trace's own resolved wire delayed
// by three cycles (registered drive, meta, synced, then consumed by core).
function resolve(run, options) {
  const slots = exchange(options);
  const idle = 15 & ~(options.busy || 0); let wires;
  for (let pass = 0; pass < 80; pass++) {
    const trace = run(t => wires?.[t - 3] ?? idle);
    wires = bus(trace, slots, options);
    if (trace.pins.every((pin,t) => pin === (wires[t - 3] ?? idle)))
      return { trace, wires, slots };
  }
  throw Error('bus feedback did not converge');
}

// UM10204 Rev 7, Table 11. Tick counts at 60 MHz, digital edges only.
function inspect({ trace, wires, slots }, options) {
  const { khz, busy, nack, timeoutSlot, mode, response } = options;
  const [period, low, high, startSetup, setup, free, valid] = khz === 100
    ? [600,282,240,282,15,282,207] : [150,78,36,36,6,78,54];
  const timeout = timeoutSlot !== undefined;
  assert.equal(trace.fault, Boolean(busy || timeout || nack), 'fault flag');
  assert.equal(trace.oe.at(-1), 0, 'release on exit');
  if (!trace.fault) assert.equal(trace.rx.at(-1), mode === 'write' ? 0 : response, 'RX');
  let prev = 15, start = -1, stop = -1, fall = -1, rise = -1, lastSda = 0;
  let slot = -1, starts = 0, release = -1;
  const lows = [], highs = [], periods = [];
  for (let t = 0; t < trace.cycles; ++t) {
    const oe = trace.oe[t], w = wires[t];
    assert.equal(oe & 12, 0, 'unused lanes');
    assert.equal(oe & trace.value[t], 0, 'open drain');
    if (busy) {
      assert.equal(oe, 0, 'bus busy');
      continue;
    }
    if (t && (trace.oe[t-1] & 2) && !(oe & 2)) release = t;
    if ((prev ^ w) & 1) {
      assert.equal((prev ^ w) & 2, 0, 'SDA/SCL simultaneous edges');
      if (w & 2) {
        if (!(w & 1)) {
          if (starts++) {
            assert.equal(slots[slot].edge, 'restart');
            assert.ok(t - rise >= startSetup, 'repeated START setup');
          } else assert.ok(t >= free, 'idle before START');
          start = t;
        } else {
          assert.equal(slots[slot].edge, 'stop');
          assert.equal(stop, -1, 'extra STOP');
          assert.ok(t - rise >= high, 'STOP setup');
          stop = t;
        }
      } else if (!(timeout && t === trace.cycles - 1)) {
        assert.ok(t - fall >= 20, 'digital hold margin');
        assert.ok(t - fall <= valid, 'SDA valid after SCL falls');
      }
      lastSda = t;
    }
    if ((prev ^ w) & 2) {
      if (!(w & 2)) {
        assert.ok(start >= 0 && stop < 0, 'clock outside transfer');
        if (start > rise) assert.ok(t - start >= high, 'START hold');
        if (rise >= 0) {
          highs.push(t - rise);
          assert.ok(t - rise >= high, 'high time');
        }
        fall = t;
        slot++;
        assert.ok(slots[slot], 'too many clocks');
        release = -1;
      } else {
        assert.ok(fall > rise && release > fall, 'unexpected SCL rise');
        const event = slots[slot];
        assert.equal(t - release, options.stretch?.[slot] ?? 0, 'stretch');
        lows.push(t - fall);
        assert.ok(t - fall >= low, 'low time');
        assert.ok(t - lastSda >= setup, 'data setup');
        if (rise >= 0) {
          periods.push(t - rise);
          assert.ok(t - rise >= period, 'SCL rate limit');
        }
        rise = t;
        assert.equal(w & 1, event.bit, 'bus bit ' + slot);
        assert.equal(oe & 1, Number(event.owner === 'controller' && !event.bit),
          'SDA ownership ' + slot);
      }
    }
    if (slot >= 0 && slots[slot].owner === 'target' && t >= fall + 24)
      assert.equal(oe & 1, 0, 'controller must release SDA');
    prev = w;
  }
  if (busy) return;
  if (timeout) {
    assert.equal(slot, timeoutSlot, 'timeout position');
    assert.equal(stop, -1, 'no STOP on stuck SCL');
    assert.ok(release > fall && fall > rise);
    assert.equal(trace.cycles - release, 6001, 'WAIT deadline');
    return;
  }
  assert.equal(slot + 1, slots.length, 'slot count');
  assert.equal(starts, 1 + Number(slots.some(e => e.edge === 'restart')));
  assert.ok(stop > rise && trace.cycles - 1 - stop >= free, 'STOP and free time');
  assert.equal(wires.at(-1) & 3, 3, 'bus idle');
  return { minLow: Math.min(...lows), minHigh: Math.min(...highs),
    minPeriod: Math.min(...periods), maxPeriod: Math.max(...periods) };
}

module.exports = { exchange, resolve, inspect };
