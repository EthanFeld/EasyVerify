'use strict';

// Standalone HDQ pin oracle. "node judge.js" verifies the frozen inputs.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const seed = 'ef26a45a364f7fc309719acef4464a71';
const eight = fn => Array.from({ length: 8 }, (_, i) => fn(i));
const bit = (x, i) => (x >> i) & 1;
const limit = i => i === 0 ? 320 : 250;

function generate() {
  let counter = 0;
  const draw = n => createHash('sha256').update(seed + '/' + counter++)
    .digest().readUInt32LE(0) % n;
  function shuffled(n, lo, hi) {
    const a = Array.from({ length: n }, (_, i) => lo + i % (hi - lo + 1));
    for (let i = n - 1; i > 0; --i) {
      const j = draw(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const cases = [{ name: 'example', address: 0x25, data: 0x96,
    gaps: eight(() => 200), widths: eight(i => bit(0x96, i) ? 40 : 120) }];

  // Each bit position sees every legal integer spacing and low duration.
  const addresses = shuffled(256, 0, 127);
  const gaps = eight(i => shuffled(256, 190, limit(i)));
  const lows = eight(() => [shuffled(128, 80, 145), shuffled(128, 32, 50)]);
  for (const data of shuffled(256, 0, 255)) {
    cases.push({ name: 'sweep-' + data, address: addresses.pop(), data,
      gaps: gaps.map(a => a.pop()), widths: lows.map((a, i) => a[bit(data, i)].pop()) });
  }
  for (const data of [0, 255, 85, 170]) {
    for (let k = 0; k < 4; ++k) {
      cases.push({ name: 'corner-' + data + '-' + k, address: draw(128), data,
        gaps: eight(i => k & 1 ? limit(i) : 190),
        widths: eight(i => bit(data, i) ? (k & 2 ? 50 : 32) : (k & 2 ? 145 : 80)) });
    }
  }

  function fresh(name, data) {
    return { name, address: draw(128), data,
      gaps: eight(i => 190 + draw(limit(i) - 189)),
      widths: eight(i => bit(data, i) ? 32 + draw(19) : 80 + draw(66)) };
  }
  // Follow every failure with a new valid read on the same image.
  for (let i = 0; i < 8; ++i) {
    for (const kind of ['missing', 'late', 'long', 'stuck']) {
      for (const data of [255, draw(256)]) {
        const name = kind + '-' + i + '-' + cases.length;
        const edge = kind === 'missing' || kind === 'late';
        const v = fresh(name, edge ? data : data & ~(1 << i));
        if (edge) v.gaps[i] = kind === 'missing' ? -1 : limit(i) + 1;
        else v.widths[i] = kind === 'stuck' ? -1 : 146;
        cases.push(v, fresh('recover-' + name, draw(256)));
      }
    }
  }
  return cases;
}

// Intervals are in pad time [fall, rise). Only observation deadlines incur +3.
function expectation({ address, gaps, widths }) {
  const tx = eight(i => bit(address, i)).reduce((a, b) => 2 * a + b, 0);
  const host = t => {
    if (t < 260) return +(t >= 0 && t < 210);
    const i = Math.floor((t - 260) / 200);
    return +(i < 8 && (t - 260) % 200 < (bit(address, i) ? 40 : 120));
  };
  const pulses = [];
  const peer = t => {
    for (const [start, stop] of pulses) {
      if (t < start) return 0;
      if (t < stop) return 1;
    }
    return 0;
  };
  let fall = 1660, rx = 0;
  const finish = (end, fault) => ({ tx, rx, end, fault, host, peer });
  for (let i = 0; i < 8; ++i) {
    const deadline = fall + limit(i) + 3;
    if (gaps[i] === -1) return finish(deadline, 1);
    fall += gaps[i];
    const width = widths[i] === -1 ? Infinity : widths[i];
    // Even a late physical edge can be present before the timeout.
    pulses.push([fall, fall + width]);
    if (fall + 3 > deadline) return finish(deadline, 1);
    rx = 2 * rx + +(width <= 50);
    if (width > 145) return finish(fall + 3 + 145, 1);
  }
  return finish(fall + 3 + 250, 0);
}

function verify(vectors) {
  assert.deepEqual(vectors, generate());
  assert.equal(new Set(vectors.map(v => v.name)).size, vectors.length);
  const legal = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  let faults = 0;
  for (const [j, v] of vectors.entries()) {
    assert(legal(v.address, 0, 127) && legal(v.data, 0, 255));
    assert.equal(v.gaps.length, 8);
    assert.equal(v.widths.length, 8);
    let errors = 0;
    for (let i = 0; i < 8; ++i) {
      const g = v.gaps[i], w = v.widths[i];
      if (g === -1 || g === limit(i) + 1) ++errors;
      else assert(legal(g, 190, limit(i)));
      if (bit(v.data, i)) assert(legal(w, 32, 50));
      else if (w === -1 || w === 146) ++errors;
      else assert(legal(w, 80, 145));
    }
    const e = expectation(v);
    assert.equal(e.fault, errors);
    if (errors) {
      ++faults;
      assert.equal(expectation(vectors[j + 1]).fault, 0);
    } else {
      assert.equal(e.rx, parseInt(v.data.toString(2).padStart(8, '0').split('').reverse().join(''), 2));
    }
  }
  assert.equal(faults, 64);
  const sample = vectors[0], e = expectation(sample);
  assert.deepEqual([e.tx, e.rx, e.end, e.fault], [0xa4, 0x69, 3513, 0]);
  assert.deepEqual([-1, 0, 209, 210, 259, 260, 299, 300, 1779, 1780].map(e.host),
    [0, 1, 1, 0, 0, 1, 1, 0, 1, 0]);
  assert.deepEqual([-1, 1859, 1860, 1979, 1980].map(e.peer), [0, 0, 1, 1, 0]);
  const check = changes => {
    const { rx, end, fault, peer } = expectation({ ...sample, ...changes });
    return [rx, end, fault, peer(end)];
  };
  assert.deepEqual(check({ gaps: sample.gaps.with(0, -1) }), [0, 1983, 1, 0]);
  assert.deepEqual(check({ gaps: sample.gaps.with(3, 251) }), [3, 2513, 1, 1]);
  assert.deepEqual(check({ widths: sample.widths.with(3, 146) }), [6, 2608, 1, 0]);
  assert.deepEqual(check({ widths: sample.widths.with(3, -1) }), [6, 2608, 1, 1]);
}

if (require.main === module && process.argv[2] === '--write') {
  const rows = generate().map(v => JSON.stringify(v));
  require('node:fs').writeFileSync(__dirname + '/vectors.json', '[\n' + rows.join(',\n') + '\n]\n');
}
const vectors = require('./vectors.json');
if (require.main === module) {
  verify(vectors);
  console.log(vectors.length + ' HDQ vectors verified');
}
module.exports = { vectors, expectation, generate };
