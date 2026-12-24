'use strict';

// Independent wire-level oracle. This file deliberately imports no assembler,
// emulator or example sources. Tick zero is the first execution edge, and the
// final sample includes the edge that stops the engine.
const assert = require('node:assert/strict');

module.exports = function protocols(run) {
  const byProgram = { uart: 0, spi: 0, i2c: 0, pulse: 0 };
  let ticks = 0;

  function check(name, tx, pins, length, rx, fault, label) {
    const trace = run(name, tx, pins);
    const id = name + ' TX=' + tx.toString(16).padStart(2, '0') + ' ' + label;
    assert.equal(trace.cycles, length, id + ' stop time');
    assert.equal(trace.value.length, length, id + ' value trace length');
    assert.equal(trace.oe.length, length, id + ' enable trace length');
    assert.equal(trace.fault, fault, id + ' fault');
    assert.equal(trace.rx, rx, id + ' received byte');
    byProgram[name]++;
    ticks += length;
    // A released pin has no externally observable output value. Its output
    // enable, including the enables on all unused lanes, is always checked.
    return function expect(t, oe, driven) {
      if (trace.oe[t] !== oe || (trace.value[t] & oe) !== driven) {
        assert.fail(id + ' tick ' + t + ' expected OE=' + oe + ', driven=' + driven +
          ', got OE=' + trace.oe[t] + ', value=' + trace.value[t]);
      }
    };
  }

  // 8N1. Bit position zero holds the initial mark, one is the start bit,
  // positions 2..9 are LSB first. Check every tick, including HALT.
  for (let tx = 0; tx < 256; tx++) {
    const frame = 1 | (tx << 2) | (1 << 10);
    const length = 11 * 521 + 1;
    const expect = check('uart', tx, t => (t ^ tx) & 15, length, 0, false, '8N1');
    for (let t = 0; t < length; t++) {
      const slot = Math.min(Math.floor(t / 521), 10);
      expect(t, 1, (frame >>> slot) & 1);
    }
  }

  // Mode 0. A permutation covers all 256 receive values in 256 frames,
  // without assuming that MISO is wired to MOSI. Four additional digital
  // probes invert MISO except at the sample tick to detect off-by-one reads.
  function spi(tx, response, probe) {
    const first = 6, end = first + 8 * 12, length = end + 12 + 1;
    function pins(t) {
      const k = t - first;
      if (k < 0 || t >= end) return 0;
      const data = (response >>> (7 - Math.floor(k / 12))) & 1;
      const miso = probe && k % 12 !== 6 ? 1 - data : data;
      return (miso << 3) | (t & 7);
    }
    const expect = check('spi', tx, pins, length, response, false, probe ? 'sample probe' : 'mode 0');
    for (let t = 0; t < length; t++) {
      const k = t - first;
      if (t < first || t >= end + 6) expect(t, 7, 4);
      else if (t >= end) expect(t, 7, 0);
      else {
        const mosi = (tx >>> (7 - Math.floor(k / 12))) & 1;
        const clock = k % 12 >= 6 ? 2 : 0;
        expect(t, 7, clock | mosi);
      }
    }
  }
  for (let tx = 0; tx < 256; tx++) spi(tx, (tx * 157 + 73) & 255, false);
  for (const tx of [0, 0xff, 0xaa, 0x55]) spi(tx, tx ^ 0xff, true);

  // A nine-clock I2C exchange and STOP. Model a target with pull-ups and an
  // independently specified number of missed SCL observations at each wait.
  // Only SDA/SCL can be driven and both must be open drain. The probe cases
  // are digital sampling tests, not examples of compliant physical peers.
  function i2c(tx, nack, misses, probe = false) {
    const input = new Uint8Array(14000).fill(15);
    const enables = new Uint8Array(input.length);
    input.fill(14, 300, 600);
    enables.fill(1, 300, 600);
    let base = 600;
    let fault = false, rx = 0;
    for (let slot = 0; slot < 10; slot++) {
      const ack = slot === 8, stop = slot === 9;
      const driveSda = stop ? 1 : ack ? 0 : 1 - ((tx >>> (7 - slot)) & 1);
      const sda = ack ? nack : 1 - driveSda;
      const rise = base + 301 + misses[slot];
      // The target holds SCL low right up to the selected observation.
      input.fill(12 | sda, base, rise);
      enables.fill(2 | driveSda, base, base + 300);
      if (misses[slot] === 600) {
        // The 600th miss is itself the final tick and must release all pins.
        enables.fill(driveSda, base + 300, rise - 1);
        base = rise;
        fault = true;
        break;
      }
      const end = rise + 301;
      input.fill(14 | sda, rise, end);
      enables.fill(driveSda, base + 300, end);
      if (ack) {
        rx = nack;
        if (probe) {
          input.fill(14 | (1 - nack), base, end);
          input.fill(12 | (1 - nack), base, rise);
          input[rise + 1] = 14 | nack;
        }
      }
      base = end;
    }
    const length = fault ? base : base + 301;
    const label = (nack ? 'NACK ' : 'ACK ') + misses.join(',') + (probe ? ' sample probe' : '');
    const expect = check('i2c', tx, t => input[t] ?? 15, length, rx, fault, label);
    for (let t = 0; t < length; t++) expect(t, enables[t], 0);
  }
  const zero = () => Array(10).fill(0);
  for (let tx = 0; tx < 256; tx++) {
    i2c(tx, (tx >>> 3) & 1, tx % 2 ? zero().map((_, k) => (tx * 31 + k * 47) % 600) : zero());
  }
  for (const nack of [0, 1]) {
    i2c(0xa5, nack, zero(), true);
    i2c(0x5a, nack, Array(10).fill(599));
    for (let slot = 0; slot < 10; slot++) {
      const misses = zero();
      misses[slot] = 600;
      i2c(0, nack, misses);
    }
  }

  // Custom pulse protocol. Pin 2 is asserted for one tick only. Pin 3
  // presents the opposite choice outside the branch tick to test its timing.
  for (let misses = 0; misses <= 100; misses++) {
    for (let long = 0; long <= 1; long++) {
      const ready = 10 + misses, start = ready + 2;
      const end = start + (long ? 17 : 7);
      const fault = misses === 100;
      const length = fault ? 110 : end + 11;
      const pins = t => (t === ready ? 4 : 0) | ((t === ready + 1 ? long : 1 - long) << 3);
      const expect = check('pulse', 0, pins, length, 0, fault, 'wait=' + misses + ' long=' + long);
      for (let t = 0; t < length; t++) {
        expect(t, fault && t === length - 1 ? 0 : 1, t >= start && t < end ? 1 : 0);
      }
    }
  }
  return { checks: Object.values(byProgram).reduce((a, b) => a + b, 0), ticks, byProgram };
};
