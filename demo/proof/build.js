'use strict';
// Recreate the traces with actual firmware loads on the submitted RTL.
// No browser, network, npm packages or external assets are needed.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {assemble, hex} = require('../../lib/isa');
const {check} = require('../../lib/check');
const {reschedule} = require('../../lib/reschedule');
const {simulate} = require('../../lib/sim');
const {publicCases, diff} = require('../../trial/common');
const corpus = require('../../trial/private/corpus');
const vectors = require('../../trial/private/vectors');
const {escapes} = require('../../trial/results/coverage.json');
const read = file => fs.readFileSync(path.resolve(__dirname,file),'utf8').replace(/\r\n/g,'\n');
const root = path.resolve(__dirname,'../..');
const runs = [];
const fault = (pc,bit) => {
  const e = escapes.find(e => e.id==='T06' && e.pc===pc && e.bit===bit);
  assert.ok(e && e.label==='stream-0' && e.tx===0);
  return e;
};

function example(id, changes) {
  const task = corpus.find(t => t.id === id);
  const original = assemble(task.source);
  const packed = reschedule(original).words;
  assert.equal(packed.map(hex).join('\n'),read('../../trial/firmware/'+id+'.hex').trim());
  const stimuli = publicCases.concat(vectors(task)[0]);
  const images = changes.map(change => {
    const words = packed.slice();
    if (change) {
      const {pc,bit,from,to} = change;
      assert.equal(hex(words[pc]),from);
      words[pc] = (words[pc] ^ (1<<bit)) >>> 0;
      assert.equal(hex(words[pc]),to);
      assert.throws(() => check(original,words), /equivalence failed/);
    } else check(original,words);
    const traces = stimuli.map(({tx,read},index) => {
      const ref = task.trace(tx,read);
      const model = simulate(words,tx,read);
      // Confirm these are exactly the two escapes in the recorded trial.
      assert.equal(diff(ref,model),change && index===4 ? change.reason : null);
      const capture = {tx,pins:Array.from(model.pins,p=>p.toString(16)).join('')};
      runs.push({words,model,capture});
      return capture;
    });
    return {change:change ? {pc:change.pc,bit:change.bit} : null, words, traces};
  });
  return {id,source:task.source,images};
}
const records = {vela:example('T06',[null,fault(5,29),fault(6,17)]),reed:example('T10',[null])};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'ev-proof-'));
let clocks = 0;
try {
  // Decimal word count followed by TX, instructions and pin masks in hex.
  const file = runs.map(({words,capture}) =>
    [words.length,capture.tx.toString(16),...words.map(hex),...capture.pins].join(' ')
  ).join('\n')+'\n';
  fs.writeFileSync(path.join(tmp,'replay.dat'),file);
  const opts = {cwd:tmp,encoding:'utf8',timeout:30000,windowsHide:true};
  execFileSync('iverilog',['-g2012','-s','tb_proof','-o','bench.vvp',
    path.join(root,'src/ev_core.v'),path.join(__dirname,'tb_proof.v')],opts);
  const log = execFileSync('vvp',['bench.vvp'],opts).replace(/\r\n/g,'\n');
  const chunks = log.split('START\n');
  assert.equal(chunks.shift(),'');
  assert.equal(chunks.length,runs.length);
  runs.forEach(({model,capture},i) => {
    const lines = chunks[i].trim().split('\n');
    assert.equal(lines.length,model.cycles);
    clocks += lines.length;
    capture.bus = lines.map((line,t) => {
      const [,bus,shift,running,done,error] =
        /^T ([0-9a-f]{4}) ([0-9a-f]{2}) ([01]) ([01]) ([01])$/.exec(line) ||
          assert.fail('bad RTL sample '+line);
      const last = t===lines.length-1;
      assert.equal(+done,Number(last));
      assert.equal(+running,Number(!last));
      assert.equal(+error,Number(last && model.fault));
      assert.equal(parseInt(bus,16),model.value[t]<<12 | model.oe[t]<<8 | model.rx[t]);
      if(last){
        assert.equal(parseInt(shift,16),model.txFinal);
        capture.txFinal=parseInt(shift,16);
        capture.fault=Boolean(+error);
      }
      return bus;
    }).join('');
  });
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}

const modules = ['isa','check','optimizer','reschedule','sim'].map(name =>
  '(function(module){\n'+read('../../lib/'+name+'.js')+
  '\nmodules["./'+name+'"]=module.exports;})({exports:{}});');
const js = ["'use strict';","const modules=Object.create(null), require=id=>modules[id];",
  ...modules,'const records='+JSON.stringify(records)+';',read('lab.js')].join('\n');
const html = read('page.html').replace('<!-- BUNDLE -->',() =>
  '<script>\n'+js.replace(/<\/script/ig,'<\\/script')+'\n</script>');
require('./smoke')(html);
if (process.argv.includes('--check')) {
  assert.ok(html===read('index.html'),'Stale bundle. Run node demo/proof/build.js');
} else {
  fs.writeFileSync(path.join(__dirname,'index.html'),html);
}
console.log('Proof lab passed. '+runs.length+' Icarus replays, '+clocks+' RTL clocks, browser callbacks and live equivalence checks.');
