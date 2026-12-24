'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { simulate } = require('../../lib/sim');
const { build, compile } = require('./build');
const { exchange, resolve, inspect } = require('./peer');

const rtl = process.argv.includes('--rtl'), vectors = [];
const summary = { nominalHz: 60_000_000, cases: 0, cycles: 0, examples: [] };
for (const khz of [100,400]) for (const mode of ['write','read','combined']) {
  const name = mode + '-' + khz + '.ev';
  const source = fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n/g,'\n');
  assert.equal(source, build({mode,khz}), 'stale example ' + name);
  const words = compile(source);
  const base = { mode, khz, address: 0x40, data: mode === 'write' ? 0x96 : 0, response: 0xad };
  const n = exchange(base).length;
  const before = summary.cases;
  function test(overrides, replay = false) {
    const o = { ...base, ...overrides };
    const tx = mode === 'write' ? o.data : o.address * 2 + Number(mode === 'read');
    try {
      const result = resolve(read => simulate(words, tx, read, 60000), o);
      const timings = inspect(result, o);
      const { trace } = result;
      summary.cases++;
      summary.cycles += trace.cycles;
      if (rtl && replay) vectors.push({ name: name + JSON.stringify(overrides), words, tx, ...trace });
      return { cycles: trace.cycles, ...timings };
    } catch (e) {
      throw Error(name + ' ' + JSON.stringify(o), {cause: e});
    }
  }
  const nominal = test({}, true);
  assert.equal(nominal.minPeriod, 60000 / khz);
  // Each payload byte at both rates. Read tests also sweep valid addresses.
  for (let byte = 0; byte < 256; byte++)
    test(mode === 'write' ? {data: byte} : {response: byte, address: 8 + byte % 112});
  for (let nack = 1; nack <= (mode === 'write' ? 2 : mode === 'read' ? 1 : 3); ++nack)
    test({nack}, true);
  test({busy: 1}, true);
  test({busy: 2}, true);
  test({stretch: Array.from({length:n}, (_,i) => i * 3 + 2)}, true);
  // WAIT begins one clock after SCL release. A physical rise at +5997
  // is consumed at +6000, exactly on the inclusive deadline.
  test({stretch: {0:5997}}, true);
  for (let slot = 0; slot < n; ++slot)
    test({stretch: {[slot]: 7000}, timeoutSlot: slot},
      slot === 0 || slot === n - 1 || slot === 8 || slot === 18);
  summary.examples.push({ name, words: words.length, cases: summary.cases - before, nominal });
}
assert.throws(() => compile('branch 0 1 nack\nhalt\n'), /missing forward/);
assert.throws(() => compile('nack:\nhalt\nnack:\nhalt\n'), /duplicate/);
assert.throws(() => compile(build({mode:'combined',khz:400,register:0x35})), /image needs/);
assert.throws(() => build({mode:'read',khz:401}), RangeError);
if (rtl) summary.icarus = require('../../test/cosim')(vectors);
const report = JSON.stringify(summary,null,2) + '\n';
if (process.argv.includes('--save')) {
  assert.ok(rtl, 'use --rtl --save to replace results');
  fs.writeFileSync(path.join(__dirname,'results.json'), report);
}
process.stdout.write(report);
