'use strict';
// Wire-level models only. No ISA, source builder or simulator dependencies.
const assert = require('node:assert/strict');

// State after rising TCK, indexed by current TAP state and TMS.
const next = {
  reset: ['idle', 'reset'], idle: ['idle', 'selD'],
  selD: ['capD', 'selI'], capD: ['shiftD', 'exitD'],
  shiftD: ['shiftD', 'exitD'], exitD: ['pauseD', 'updateD'],
  pauseD: ['pauseD', 'exit2D'], exit2D: ['shiftD', 'updateD'],
  updateD: ['idle', 'selD'], selI: ['capI', 'reset'],
  capI: ['shiftI', 'exitI'], shiftI: ['shiftI', 'exitI'],
  exitI: ['pauseI', 'updateI'], pauseI: ['pauseI', 'exit2I'],
  exit2I: ['shiftI', 'updateI'], updateI: ['idle', 'selD'],
};

// Observe the driver's pins and synthesize the TDO response of an eight-bit
// USER register. FirstCapture is the first core edge that can capture a new
// pad value, relative to the falling TCK edge. Two more edges reach the core.
function tap(trace, tx, response, opcode, start, firstCapture) {
  let state = Object.keys(next)[start], ir = 0, dr = 0, instruction = null;
  let clocks = 0, irBits = 0, drBits = 0, irUpdates = 0, drUpdates = 0;
  const pins = new Uint8Array(trace.cycles);
  const rx = new Uint8Array(trace.cycles);
  let last = 0, lastEdge = 0, raw = 0, tdo = 1, wire = 0;
  const arrivals = new Map();
  for (let t = 0; t < trace.cycles; t++) {
    if (arrivals.has(t)) tdo = arrivals.get(t);
    pins[t] = (tdo << 3) | (t >= 3 ? trace.value[t - 3] & 7 : 0);
    assert.equal(trace.oe[t], 7, 'TAP direction');
    const v = trace.value[t] & 7, tms = v >> 2, tdi = v & 1;
    const edge = (v ^ last) & 2;
    if (edge) {
      assert.equal(t - lastEdge, 6, 'TCK half-period');
      lastEdge = t;
    }
    if (t && !(edge && !(v & 2))) assert.equal((v ^ last) & 5, 0, 'TMS/TDI setup or hold');
    if (edge && (v & 2)) {
      clocks++;
      if (clocks <= 5) assert.equal(tms, 1, 'reset pulse');
      if (clocks > 5) {
        switch (state) {
          case 'capI': ir = 1; break;
          case 'shiftI': ir = (ir >> 1) | (tdi << 5); irBits++; break;
          case 'capD':
            assert.equal(instruction, opcode, 'USER register selected');
            dr = response;
            break;
          case 'shiftD':
            wire |= (dr & 1) << drBits;
            raw = ((raw << 1) | (dr & 1)) & 255;
            dr = (dr >> 1) | (tdi << 7);
            drBits++;
            break;
        }
      }
      state = next[state][tms];
      if (clocks === 5) assert.equal(state, 'reset');
      if ([6, 18, 31].includes(clocks)) assert.equal(state, 'idle');
    } else if (edge && clocks >= 5) {
      if (state === 'updateI') {
        instruction = ir;
        assert.equal(irBits, 6);
        assert.equal(instruction, opcode, 'wrong IR');
        irUpdates++;
      }
      if (state === 'updateD') {
        assert.equal(drBits, 8);
        assert.equal(dr, tx, 'wrong DR');
        drUpdates++;
      }
      // Outside Shift the TDO pin is released, modeled with a pull-up.
      const bit = state === 'shiftD' ? dr & 1 : state === 'shiftI' ? ir & 1 : 1;
      arrivals.set(t + firstCapture + 2, bit);
    }
    rx[t] = raw;
    last = v;
  }
  assert.deepEqual([clocks, state, last, irUpdates, drUpdates], [31, 'idle', 0, 1, 1]);
  assert.equal(trace.cycles - lastEdge, 7, 'park time plus HALT');
  assert.equal(wire, response);
  return { pins, rx };
}

// Decode LED data from physical pulse widths, measuring through HALT.
function pixel(trace, green, red, blue) {
  const ns = ticks => ticks * 1000 / 60;
  let last = 0, start = 0;
  const bits = [];
  for (let t = 0; t < trace.cycles; t++) {
    assert.equal(trace.oe[t], 1, 'LED direction');
    assert.equal(trace.rx[t], 0, 'unexpected LED receive');
    const level = trace.value[t] & 1;
    if (last === level) continue;
    const width = ns(t - start);
    if (level) {
      if (!bits.length) assert.ok(width > 280000, 'initial reset');
      else assert.ok(width >= 580 && width <= 1000, 'invalid low pulse');
    } else {
      if (width >= 220 && width <= 380) bits.push(0);
      else if (width >= 580 && width <= 1000) bits.push(1);
      else assert.fail('invalid high pulse ' + width + ' ns');
    }
    last = level;
    start = t;
  }
  assert.equal(last, 0);
  assert.ok(ns(trace.cycles - start - 1) > 280000, 'latch low before HALT');
  assert.equal(bits.length, 24);
  const channels = [0, 8, 16].map(k => parseInt(bits.slice(k, k + 8).join(''), 2));
  assert.deepEqual(channels, [green, red, blue], 'pixel GRB');
  assert.equal(trace.cycles, 2 * 18432 + 24 * 75 + 1, 'frame duration');
}

module.exports = { tap, pixel };
