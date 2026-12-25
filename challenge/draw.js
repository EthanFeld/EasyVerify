'use strict';
// Public experiment plan. No network, working Git tree or third-party packages needed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const freeze = 'e6abe648d8edd127b446b3f72a11e88cd9315461';
const inputs = {
  'src/ev_core.v': 'a7b2bac9a9535b9edb17a1f93c11a0ed426c867f',
  'src/tt_um_easyverify.v': '23b72a5057b62e47e7fa89a907389872957f91b8',
  'src/config.json': '04a11e3cd1bc97c14e149a127a9b16aa037d8111',
  'lib/check.js': 'f99c149c7016865048a50e852dd08eb5e14bfda6',
  'lib/isa.js': '31f2a730d56768cfdcc3d2d8b9cbf2d0c0dcc46f',
  'lib/optimizer.js': '7364541408a26dafd71f6ee7949a43dcf7587a00',
  'lib/reschedule.js': '5aa2a98ddf9502d76940de658512dbf40397d71d'
};
const pool = {
  onewire: '1-Wire peripheral presence pulse in response to reset',
  i2s: 'I2S controller, one stereo frame including the WS to MSB delay',
  ps2: 'PS/2 device-to-host frame capture including start and stop',
  dshot: 'DShot600 command with checksum and variable pulse widths',
  pdm: 'PDM microphone clock and capture, at least 64 samples',
  hx711: 'HX711 converter emulation, 24 bits and a gain selection clock',
  microwire: '93C46-style Microwire READ, byte organization',
  swd: 'SWJ JTAG-to-SWD selection sequence and line resets',
  apa102: 'APA102 LED start, pixel and end clocks',
  wiegand: 'Wiegand-26 reader output including both parity bits',
  manchester: 'Manchester transmit, 10 Mbit/s, known preamble and data',
  ws2801: 'WS2801 clocked RGB pixel and latch gap',
  dmx: 'DMX512 break, mark, start code and two 8N2 channel slots',
  midi: 'MIDI serial Note On message including status, key and velocity',
  rc5: 'RC-5 infrared envelope, complete biphase command',
  lin: 'LIN header with break, sync and protected identifier'
};
function draw(id) {
  assert.match(id, /^[1-9][0-9]+$/);
  for (const [file, sha] of Object.entries(inputs)) {
    const data = fs.readFileSync(path.join(__dirname, '..', file));
    const blob = crypto.createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
    assert.equal(blob, sha, file + ' differs from the frozen inputs');
  }
  const ranked = Object.keys(pool).map(name => ({
    name, rank: crypto.createHash('sha256').update([freeze,id,name].join('/')).digest('hex')
  })).sort((a,b) => a.rank.localeCompare(b.rank));
  return ranked.slice(0,12).map(x => x.name);
}
if (require.main === module) {
  for (const name of draw(process.argv[2])) console.log(name, pool[name]);
}
module.exports = {freeze, draw, pool};
