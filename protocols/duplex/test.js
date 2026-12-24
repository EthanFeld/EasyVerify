'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { compact } = require('../../ev');
const { hex } = require('../../lib/isa');
const { decodeRx } = require('../serial');

// Independent traffic. Offset 521 aligns the two start bits. Offsets
// below, at and above 779 cover each possible ordering of the HALTs.
const vectors = [
  // outbound, peer byte, start offset, diagnostic
  [0xa3, 0x96,  521, 0],
  [0x00, 0xe5,   17, 0],
  [0xff, 0x42,  779, 0],
  [0x5a, 0x01, 1200, 0],
  [0xc1, 0x87,   35, 1],
  [0x96, 0x00,    0, 2],
  [0x55, 0x53, 1050, 0]
];

function suite(cwd) {
  const write = (name, words) =>
    fs.writeFileSync(path.join(cwd, name + '.hex'), words.map(hex).join('\n') + '\n');
  function program(direction) {
    const file = 'uart-' + direction + '-115200.ev';
    const source = fs.readFileSync(path.join(__dirname, '../serial', file), 'utf8');
    const image = compact(source);
    write(direction, image.words);
    return {file, expanded:image.input.length, words:image.words.length};
  }
  const a = program('tx'), b = program('rx');
  write('cases', vectors.map(([tx,rx,start,kind]) => tx << 24 | rx << 16 | kind << 14 | start));
  const run = (tool, args) => execFileSync(tool, args,
    {cwd, encoding:'utf8', timeout:120000, windowsHide:true});
  const rtl = path.join(__dirname, '../../rtl');
  run('iverilog', ['-g2012', '-s', 'tb_duplex', '-o', 'duplex.vvp',
    '-Ptb_duplex.A_WORDS=' + a.words, '-Ptb_duplex.B_WORDS=' + b.words,
    '-Ptb_duplex.CASES=' + vectors.length, path.join(rtl,'ev_core.v'),
    path.join(rtl,'ev_top.v'), path.join(__dirname,'tb_duplex.v')]);
  const output = run('vvp', ['duplex.vvp']).split(/\r?\n/);
  assert.ok(output.includes('PASS paired UART'), output.join('\n'));
  const pairs = output.filter(line => line.startsWith('PAIR '));
  assert.equal(pairs.length, vectors.length);
  const cases = vectors.map(([tx,peer,start,kind], id) => {
    const [,index,raw,code,length] = pairs[id].split(' ');
    assert.equal(Number(index), id);
    assert.equal(Number(code), kind);
    const cycles = Number(length);
    assert.ok(Number.isSafeInteger(cycles) && cycles > 0);
    const frame = { tx, peer:kind === 2 ? null : peer,
      startAt:kind === 2 ? null : start, cycles };
    if (kind) return {...frame, fault:kind === 1 ? 'low stop' : 'no start'};
    const rawB = parseInt(raw,16), decoded = decodeRx(rawB);
    assert.equal(decoded, peer, 'host byte mismatch at case ' + id);
    return {...frame, rawB, decoded};
  });
  return { clockHz:60000000, bitClocks:521, a, b, abortAndReuse:true,
    checkedExecutionClocks:cases.reduce((sum,c) => sum + c.cycles, 0), cases };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(),'ev-duplex-'));
try {
  const json = JSON.stringify(suite(work), null, 2) + '\n';
  if (process.argv.includes('--save')) fs.writeFileSync(path.join(__dirname,'results.json'), json);
  process.stdout.write(json);
} finally {
  fs.rmSync(work, {recursive:true, force:true});
}
