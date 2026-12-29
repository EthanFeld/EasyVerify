'use strict';
// Recompute both published scores, then record compact pin and RX changes
// for the inspector. No simulator or file access is required in the browser.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { compact } = require('../../ev');
const { simulate } = require('../../lib/sim');
const { read, verify, evaluate } = require('../../challenge/hdq/score');
const { vectors, expectation } = require('../../challenge/hdq/judge');
const { guard, witness: extra } = require('../../challenge/hdq/proof');

const { publicCases, heldOut } = verify();
assert.deepEqual([publicCases, heldOut, vectors.length], [1, 400, 401]);
const first = read('read.ev').toString();
const repair = read('repaired.ev').toString();
assert.equal(guard(repair, 1), first);
const control = guard(repair, 74);
const images = [first, repair, control].map((source, i) => {
  const score = evaluate(source);
  if (i < 2) assert.deepEqual(score, JSON.parse(read(['first.json', 'repaired.json'][i])));
  assert.equal(score.passed, i ? 401 : 0);
  assert.equal(score.words, 18);
  return compact(source).words;
});

function record(v, index) {
  const { tx, end, fault, rx, host, peer } = expectation(v);
  const pins = t => Number(!host(t - 3) && !peer(t - 3)) | ((t * 13 + index * 7) & 14);
  const edges = [[], [], []];
  let previous = [0, 0, 1];
  for (let t = 0; t <= end; ++t) {
    const levels = [host(t), peer(t), pins(t) & 1];
    for (let j = 0; j < 3; ++j) if (previous[j] !== levels[j]) edges[j].push(t);
    previous = levels;
  }
  const runs = images.map((words, i) => {
    // Run past the scorer's limit to observe the prefix of a late run,
    // but never use behavior after the specified deadline as evidence.
    const trace = simulate(words, tx, pins, 5000);
    const last = Math.min(end, trace.cycles - 1);
    const changes = [[0, 0]];
    for (let t = 0; t <= last; t++) {
      assert.equal(trace.oe[t], host(t));
      assert.equal(trace.value[t], 0);
      if (trace.rx[t] !== changes.at(-1)[1]) changes.push([t, trace.rx[t]]);
    }
    const status = trace.cycles > end + 1 ? 'Running' : trace.fault ? 'Timeout' : 'HALT';
    const pass = trace.cycles === end + 1 && +trace.fault === fault && trace.rx[end] === rx;
    assert.equal(pass, i === 1 || (i === 2 && v !== extra));
    return { last, status, changes, pass };
  });
  return { ...v, tx, end, rx, fault, edges, runs };
}
const data = [...vectors, extra].map(record);
assert.equal(data[0].runs[0].last, 1926);
assert.equal(data[0].end, 3513);
assert.equal(data.at(-1).end, 1998);
assert.equal(data.at(-1).runs[2].status, 'Running');
const local = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const html = local('page.html').replace('/* DATA */', () => 'const cases = ' + JSON.stringify(data) + ';')
  .replace('/* APP */', () => local('app.js'));

// Run the exact embedded script, including all quick picks and timing views.
const nodes = new Map([...html.matchAll(/ id="(\w+)"/g)].map(m => [m[1], {
  setAttribute(name, value) { this[name] = value; },
  getBoundingClientRect() { return { left: 0, width: 100 }; }
}]));
const get = id => nodes.get(id);
const ctx = vm.createContext({ document: { getElementById: get } });
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], ctx);
const inspect = vm.runInContext('() => ({which, tick, level})', ctx);
for (const [i, c] of data.entries()) {
  get('case').value = String(i);
  get('case').onchange();
  assert.equal(inspect().which, i);
  for (const id of ['jumps', 'results']) {
    for (const [, at] of get(id).innerHTML.matchAll(/data-at="(\d+)"/g)) {
      get(id).onclick({ target: { dataset: { at } } });
      assert.equal(inspect().tick, Number(at));
    }
  }
  const { host, peer } = expectation(c);
  const { level } = inspect();
  const times = new Set([0, c.end, ...c.edges.flat().flatMap(t => [t - 1, t])]);
  for (const t of times) {
    if (t < 0) continue;
    assert.equal(level(0, t), host(t));
    assert.equal(level(1, t), peer(t));
    assert.equal(level(2, t), Number(!host(t - 3) && !peer(t - 3)));
  }
  get('full').onclick();
  get('scope').onclick({ clientX: 100 });
  assert.equal(inspect().tick, c.end);
  get('zoom').onclick();
  get('slider').value = '0';
  get('slider').oninput();
  assert.equal(inspect().tick, 0);
  assert(!/NaN|undefined/.test(get('scope').innerHTML + get('results').innerHTML));
}
for (const id of ['example', 'latest', 'late', 'legal', 'long', 'recover', 'proof']) {
  get(id).onclick();
  assert.equal(get(id)['aria-pressed'], 'true');
}
assert.equal(inspect().tick, 1998);
get('example').onclick();
assert.equal(inspect().tick, 1781);
assert.equal(inspect().level(2, 1781), 0);
assert.equal(inspect().level(2, 1783), 1);
assert.equal(inspect().level(2, 1863), 0);
if (process.argv.includes('--check')) assert.equal(local('index.html'), html, 'Rebuild the offline walkthrough');
else fs.writeFileSync(path.join(__dirname, 'index.html'), html);
console.log('PASS HDQ walkthrough: 401 cases, 3 images, counterexample, pin transitions and controls');
