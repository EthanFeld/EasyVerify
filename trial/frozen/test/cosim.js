'use strict';

// Compare a batch of cycle traces in one Icarus process. No JS ISA decoder
// is imported here. The compiled RTL sees just the instruction words and pins.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

function run(command, args, cwd, cases) {
  const p = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 300000 });
  if (p.error) throw p.error;
  const log = [p.stdout, p.stderr].join('\n').trim();
  if (p.status !== 0) {
    const match = log.match(/case=(\d+)/);
    const c = match && cases[Number(match[1])];
    const detail = c ? `\n${c.name}, tx=0x${c.tx.toString(16)}\nwords: ${Array.from(
      c.words, w => (w >>> 0).toString(16).padStart(8, '0')).join(' ')}` : '';
    throw new Error(`${command} failed (${p.signal || p.status})${detail}\n${log}`);
  }
  return log;
}

const fits = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

// $fread maps the first byte to the most significant byte of a packed reg.
function writeCase(fd, c) {
  const ticks = c.pins.length;
  const n = c.words.length;
  if (!fits(n, 64) || !n || !fits(ticks, 0x7fffffff) || !ticks ||
      !fits(c.tx, 255) || typeof c.fault !== 'boolean' ||
      [c.oe, c.value, c.rx].some(a => a.length !== ticks)) {
    throw new Error(`Invalid cosim case or trace lengths for ${c.name}`);
  }
  const frame = Buffer.allocUnsafe(4 * (n + ticks + 3));
  frame.writeUInt32BE(n, 0);
  frame.writeUInt32BE(ticks, 4);
  frame.writeUInt32BE(c.tx | (Number(c.fault) << 8), 8);
  let offset = 12;
  for (const w of c.words) {
    if (!Number.isInteger(w) || w < -0x80000000 || w > 0xffffffff) {
      throw new Error(`Invalid word in ${c.name}`);
    }
    offset = frame.writeUInt32BE(w >>> 0, offset);
  }
  for (let t = 0; t < ticks; ++t) {
    if (!fits(c.pins[t], 15) || !fits(c.value[t], 15) ||
        !fits(c.oe[t], 15) || !fits(c.rx[t], 255)) {
      throw new Error(`Out-of-range trace in ${c.name} at cycle ${t}`);
    }
    frame[offset++] = c.pins[t];
    frame[offset++] = c.value[t];
    frame[offset++] = c.oe[t];
    frame[offset++] = c.rx[t];
  }
  fs.writeFileSync(fd, frame);
  return ticks;
}

module.exports = function cosim(cases) {
  if (!cases.length) throw new Error('No RTL cases supplied');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-cosim-'));
  let cycles = 0;
  try {
    const fd = fs.openSync(path.join(dir, 'vectors.bin'), 'wx');
    try {
      const header = Buffer.alloc(4);
      header.writeUInt32BE(cases.length);
      fs.writeFileSync(fd, header);
      for (const c of cases) cycles += writeCase(fd, c);
    } finally {
      fs.closeSync(fd);
    }
    run('iverilog', ['-g2012', '-s', 'tb_compare', '-o', 'compare.vvp',
      path.join(__dirname, '..', 'rtl', 'ev_core.v'),
      path.join(__dirname, 'tb_compare.v')], dir, cases);
    const log = run('vvp', ['compare.vvp'], dir, cases);
    if (!log.split(/\r?\n/).includes(`PASS cases=${cases.length} cycles=${cycles}`)) {
      throw new Error(`Incomplete RTL run\n${log}`);
    }
    return { cases: cases.length, cycles };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
