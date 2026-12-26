'use strict';
// Decode the bytes from the serial link independently of the browser's verdict.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const reference = require('./run.json');

// Case, host drive, device drive, interval between CHECK strobes, injection.
const cases = [
  ['Clean',       2160, 1800, 4225,  0],
  ['Bad request', 1400,    0, 3466, 40],
  ['Bad reply',   1400, 1800, 3342, 40]
];

function checkPacket(row, token) {
  assert.equal(row.kind, token === 0xa5 ? 'ping' : 'measurement');
  assert.equal(row.token, token);
  assert.equal(row.requestHex, token.toString(16).padStart(2, '0'));
  assert.match(row.rawHex, /^[0-9a-f]{64}$/i);
  const b = Buffer.from(row.rawHex, 'hex');
  assert.equal(b.toString('latin1', 0, 4), 'EV20', 'image header');
  assert.equal(b[4], token, 'token echo');
  assert.equal(b[5], 0xaf, 'pass flags and no latched error');
  assert.equal(b.reduce((a, v) => a ^ v, 0), 0, 'packet XOR');
  assert.equal(row.header, 'EV20');
  assert.equal(row.echo, b[4]);
  assert.equal(row.status, b[5]);
  assert.equal(row.checksum, b[31]);
  assert.equal(row.xor, 0);
  const count = b.readUInt32LE(6);
  assert(count >= 3, 'incomplete startup');
  assert.equal(count, row.count, 'counter metadata');
  const trials = cases.map(([name, host, device, interval, injected], i) => {
    const offset = 10 + 7 * i;
    const values = [b.readUInt16LE(offset), b.readUInt16LE(offset+2),
      b.readUInt16LE(offset+4), b[offset+6]];
    assert.deepEqual(values, [host, device, interval, injected], name + ' clocks');
    return {name, host, device, interval, injected};
  });
  assert.deepEqual(row.trials, trials, 'decoded trial metadata');
  assert.equal(row.ok, true);
  assert(Number.isFinite(row.roundTripMs) && row.roundTripMs > 0);
  return count;
}

function check(data) {
  assert.equal(data.image, 'EV20');
  assert.equal(data.clockHz, 60000000);
  assert.deepEqual(data.serial, {baudRate:115200, dataBits:8, stopBits:1,
    parity:'none', flowControl:'none'});
  assert.equal(data.history.length, 1, 'expected one uninterrupted session');
  const [session] = data.history;
  assert.deepEqual(session.anomalies, []);
  assert(session.completedAt && session.elapsedMs > 0, 'missing completion');
  assert.equal(session.records.length, 32);
  assert.deepEqual(data.tokens, Array.from({length:32}, (_, i) => i+1));
  let previous = checkPacket(session.ping, 0xa5);
  const counters = session.records.map((row, i) => {
    const current = checkPacket(row, i+1);
    assert(current > previous, 'trial counter stalled or reset');
    previous = current;
    return current;
  });
  const first = counters[0], last = counters.at(-1);
  const times = session.records.map(r => r.roundTripMs).sort((a,b) => a-b);
  return {first, last, delta:last-first, elapsedMs:session.elapsedMs,
    medianMs:(times[15]+times[16])/2};
}

if (require.main === module) {
  const input = fs.readFileSync(process.argv[2] || path.join(__dirname, reference.capture.file));
  if (!process.argv[2]) {
    const digest = createHash('sha256').update(input).digest('hex');
    assert.equal(digest, reference.capture.sha256, 'archive SHA-256');
    const page = fs.readFileSync(path.join(__dirname, reference.capture.page));
    assert.equal(createHash('sha256').update(page).digest('hex'),
      reference.capture.pageSha256, 'original capture page SHA-256');
  }
  const s = check(JSON.parse(input));
  console.log('PASS ping + 32/32 samples, 96 case snapshots');
  console.log('CHECK counter %d -> %d (+%d)', s.first, s.last, s.delta);
  console.log('Host run %s ms including gaps, median serial round trip %s ms',
    s.elapsedMs.toFixed(1), s.medianMs.toFixed(2));
}
module.exports = {check};
