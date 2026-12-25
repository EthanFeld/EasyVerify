'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {compact} = require('../../ev');
const {hex} = require('../../lib/isa');
const {transaction, token, encode} = require('./index');

// Independent wire monitor. No packet generation, assembler, simulated
// instruction state or internal pins participate in the decoding below.
function decode(samples) {
  const cells = [];
  for (let i = 0; i < samples.length; i += 40) {
    const part = samples.slice(i, i + 40);
    assert.equal(part.length, 40);
    assert.ok(part.every(v => v === part[0]), 'mid-bit transition');
    cells.push(part[0]);
  }
  assert.deepEqual(cells.splice(-3), [0, 0, 2], 'two SE0 then J required');
  const bits = [];
  let previous = 2, ones = 0, stuffed = 0;
  for (const state of cells) {
    assert.ok(state === 1 || state === 2);
    const bit = Number(previous === state);
    previous = state;
    if (ones === 6) {
      assert.equal(bit, 0, 'missing stuffed transition');
      ones = 0;
      stuffed++;
    } else {
      bits.push(bit);
      ones = bit ? ones + 1 : 0;
    }
  }
  assert.notEqual(ones, 6, 'missing final stuff bit');
  assert.equal(bits.length % 8, 0);
  const read = (offset, n) => bits.slice(offset, offset+n).reduceRight((v,b) => 2*v+b, 0);
  assert.equal(read(0, 8), 128, 'bad SYNC');
  const pid = read(8, 8);
  assert.equal((pid >> 4) ^ (pid & 15), 15, 'bad PID complement');

  // Check the *received* field and CRC together, normal MSB-first register
  // numbering. The encoder instead appends a reflected CRC to the field.
  function residue(width, poly) {
    const mask = (1 << width)-1;
    let reg = mask;
    for (const bit of bits.slice(16)) {
      const top = reg >> (width - 1);
      reg = (reg << 1) & mask;
      if (top !== bit) reg ^= poly;
    }
    return reg;
  }
  if (pid === 0x69) {
    assert.equal(bits.length, 32);
    assert.equal(residue(5, 0x05), 0x0c);
    return ['IN', read(16,7), read(23,4)];
  }
  if (pid === 0xc3) {
    assert.equal(bits.length, 40);
    assert.equal(residue(16, 0x8005), 0x800d);
    return ['DATA0', read(16,8), stuffed];
  }
  assert.equal(bits.length, 16);
  assert.ok(pid === 0x5a || pid === 0xd2);
  return [pid === 0x5a ? 'NAK' : 'ACK'];
}

function measure(log, dh, address, endpoint, payload) {
  const groups = [];
  const delays = [];
  for (const [,owner,ps,state] of log.matchAll(/^WIRE ([HD]) (\d+) (\d)$/gm)) {
    const clock = 2 * (owner === 'H' ? 8333 : dh);
    let g = groups.at(-1);
    if (!g || g.owner !== owner) {
      if (g) {
        // USB 2.0 §7.1.18.1 measures from SE0 -> J, one bit BEFORE release.
        const gap = (Number(ps) - g.end + g.clock*40) / (clock*40);
        assert.ok(gap >= 2 && gap <= (owner === 'D' ? 6.5 : 7.5), 'turnaround ' + gap);
        delays.push(gap);
      }
      g = {owner, clock, end:Number(ps), samples:[]};
      groups.push(g);
    }
    assert.equal(Number(ps), g.end);
    g.samples.push(Number(state));
    g.end += clock;
  }
  assert.deepEqual(groups.map(g => g.owner), payload ? ['H','D','H'] : ['H','D']);
  const packets = groups.map(g => decode(g.samples));
  assert.deepEqual(packets, payload ?
    [['IN',address,endpoint], ['DATA0',0xff,2], ['ACK']] :
    [['IN',address,endpoint], ['NAK']]);
  return delays;
}

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-usb-'));
const args = process.argv.slice(2);
if (args.length && (args[0]!=='--routed' || args.length!==3))
  throw Error('Usage: node protocols/usb/test.js [--routed netlist libs.ref]');
const gates = args.length ? require('../../challenge/routed')(args[1],args[2]) : null;
function run(tool, args) {
  return execFileSync(tool, args, {cwd, encoding:'utf8', timeout:120000, windowsHide:true});
}
function write(name, lines) {
  fs.writeFileSync(path.join(cwd, name+'.hex'), lines.join('\n')+'\n');
}
function exercise(address, endpoint, payload) {
  const sources = transaction(address, endpoint, payload);
  const n = {};
  for (const side of ['host', 'device']) {
    const {input, words} = compact(sources[side]);
    assert.ok(input.length > 64 && words.length <= 64);
    n[side] = words.length;
    write(side, words.map(hex));
    console.log('  ' + side + ' ' + input.length + ' -> ' + words.length + ' words');
  }
  const expected = token(address, endpoint);
  const original = encode(expected);
  function change(name, packet) {
    const changed = encode(packet);
    assert.equal(changed.length, 35);
    write(name, changed.map((s,i) => s ^ original[i]));
  }
  change('address', token(address ^ 1, endpoint));
  change('endpoint', token(address, endpoint ^ 1));
  change('out', [1,0,0,0,0,1,1,1, ...expected.slice(8)]); // valid PID 0xe1

  const src = path.join(__dirname, '../../src');
  const responseCells = payload ? 45 : 19;
  run('iverilog', ['-g2012', '-s', 'tb_usb', '-o', 'usb.vvp',
    '-Ptb_usb.HOST_WORDS='+n.host, '-Ptb_usb.DEVICE_WORDS='+n.device,
    '-Ptb_usb.RESPONSE_CELLS='+responseCells, '-Ptb_usb.ACK='+Number(Boolean(payload)),
    ...(gates || [path.join(src, 'ev_core.v'), path.join(src, 'tt_um_easyverify.v')]),
    path.join(__dirname, '../target/tb_target.v'), path.join(__dirname, 'tb_usb.v')]);
  const delays = [];
  const cases = 3 * (35 + responseCells) + 3;
  const ratios = gates ? [8250, 8333, 8416] : [8250, 8292, 8333, 8375, 8416];
  for (const dh of ratios) {
    const negative = !gates && dh === 8333;
    const log = run('vvp', ['usb.vvp', '+DH='+dh, ...(negative ? ['+NEGATIVE'] : [])]);
    if (!log.includes('PASS USB pair')) throw Error(log.slice(-500));
    if (negative) assert.ok(log.includes('REJECTED ' + cases));
    delays.push(...measure(log, dh, address, endpoint, payload));
  }
  console.log('  '+ratios.length+' clock ratios, ' + (gates?'clean routed exchanges':cases+' rejected cases') + ', gap ' +
    Math.min(...delays).toFixed(3) + ' to ' + Math.max(...delays).toFixed(3) + ' bit times');
}
try {
  // USB-IF, Cyclic Redundancy Checks in USB, page 5 (bits in wire order).
  assert.equal(token(0x70,4).join(''), '100101100000111001001110');
  console.log('IN 112.4 -> NAK');
  exercise(112, 4);
  console.log('IN 109.1 -> DATA0 FF -> ACK');
  exercise(109, 1, [255]);
  console.log('PASS low-speed USB IN transactions');
} finally {
  fs.rmSync(cwd, {force:true, recursive:true});
}
