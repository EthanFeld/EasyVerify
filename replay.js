'use strict';
// Run from the selected EasyVerify checkout. No npm dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const base = process.cwd();
const [suite, netlist, modelDir] = process.argv.slice(2);
const images = path.join(base, 'protocols', 'images');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'easyverify-audit-'));
const rtl = ['src/ev_core.v', 'src/tt_um_easyverify.v'].map(p => path.join(base, p));
const mapped = netlist && [
  '-DGL_TEST', '-DFUNCTIONAL', '-DSIM',
  path.resolve(modelDir, 'sg13cmos5l_io/verilog/sg13cmos5l_io.v'),
  path.resolve(modelDir, 'sg13cmos5l_stdcell/verilog/sg13cmos5l_udp.v'),
  path.resolve(modelDir, 'sg13cmos5l_stdcell/verilog/sg13cmos5l_stdcell.v'),
  path.resolve(netlist)
];
function command(program, args, cwd) {
  try {
    return execFileSync(program, args, {cwd, encoding:'utf8', maxBuffer:96*1024*1024,
      timeout:3600000, windowsHide:true});
  } catch (e) {
    // A complete trace can take megabytes. Preserve the failing end.
    throw new Error(e.message+'\n'+String(e.stdout || '').slice(-900));
  }
}
function bench(name, file, params = [], cwd = base) {
  function simulate(sources) {
    const obj = path.join(tmp, name + '.vvp');
    command('iverilog', ['-g2012','-s',name,'-o',obj,...params,...sources,file], cwd);
    const output = command('vvp', [obj], cwd).split(/\r?\n/);
    const pass = output.find(l => l.startsWith('PASS'));
    assert(pass, name + ' did not finish successfully');
    console.log((sources === rtl ? 'RTL ' : 'Gates ') + pass);
    return output.filter(l => l && !l.includes('$finish called at'));
  }
  const reference = simulate(rtl);
  if (mapped) {
    const result = simulate(mapped);
    assert.equal(result.length, reference.length, name + ' output length');
    for (let i=0; i<reference.length; i++) {
      assert.equal(result[i], reference[i], name + ' output line ' + (i+1));
    }
    console.log(name + ' matched ' + result.length + ' output lines');
  }
  return reference;
}
function copyImage(from, to) {
  fs.copyFileSync(path.join(images, from+'.hex'), path.join(tmp, to+'.hex'));
}
try {
  if (suite === 'images') {
    const source = path.join(__dirname, 'tb_images.v');
    const text = fs.readFileSync(source, 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(images,'manifest.json')));
    assert.equal(manifest.length,17);
    const names = manifest.map(entry=>entry.image.replace(/\.bin$/,''));
    assert.equal(new Set(names).size, names.length, 'duplicate firmware image');
    for (const entry of manifest) {
      const hex = entry.image.replace(/\.bin$/, '.hex');
      assert(text.includes('exercise("'+hex.slice(0,-4)+'",'+entry.words+','), 'missing stimulus for ' + hex);
      const words = fs.readFileSync(path.join(images, hex),'utf8').trim().split(/\s+/);
      assert.equal(words.length, entry.words);
      const bytes = Buffer.alloc(4 * words.length);
      words.forEach((w,i)=>bytes.writeUInt32LE(parseInt(w,16), i*4));
      assert.deepEqual(bytes, fs.readFileSync(path.join(images,entry.image)));
    }
    const lines = bench('tb_images',source);
    const done = lines.filter(l => l.startsWith('IMAGE '));
    assert.deepEqual(done.map(s=>s.split(' ')[1]).sort(), names.sort(), 'firmware coverage');
    for (const line of done) console.log(line);
    const trace = lines.filter(l=>l.startsWith('TRACE '));
    require('./decode')(base,lines);
    assert(trace.length > 100000);
    assert(lines.includes('PASS '+manifest.length+' firmware images, '+trace.length+' pin trace clocks'));
  } else if (suite === 'pins') {
    for (const name of ['tb_host','tb_pair','tb_mixed','tb_burst']) {
      bench(name, path.join(base,'rtl',name+'.v'));
    }
  } else if (suite === 'duplex') {
    const dir = path.join(base,'protocols','duplex');
    const {cases,a,b} = JSON.parse(fs.readFileSync(path.join(dir,'results.json')));
    copyImage('uart-tx-115200','tx');
    copyImage('uart-rx-115200','rx');
    const vectors = cases.map(c => {
      const fault = c.fault === 'low stop' ? 1 : c.fault === 'no start' ? 2 : 0;
      return ((c.tx << 24 | c.peer << 16 | fault << 14 | c.startAt) >>> 0)
        .toString(16).padStart(8,'0');
    });
    fs.writeFileSync(path.join(tmp,'cases.hex'), vectors.join('\n')+'\n');
    const out = bench('tb_duplex',path.join(dir,'tb_duplex.v'),
      ['-Ptb_duplex.CASES='+cases.length,'-Ptb_duplex.A_WORDS='+a.words,
       '-Ptb_duplex.B_WORDS='+b.words],tmp);
    const pairs = out.filter(x => x.startsWith('PAIR '));
    assert.equal(pairs.length, cases.length);
    pairs.forEach((s,i) => {
      const [,id,rx,code,ticks] = s.split(' ');
      assert.equal(+id,i);
      assert.equal(+ticks,cases[i].cycles);
      assert.equal(+code,cases[i].fault === 'low stop' ? 1 : cases[i].fault ? 2 : 0);
      if (!cases[i].fault) assert.equal(parseInt(rx,16),cases[i].rawB);
    });
  } else if (suite === 'spi1' || suite === 'spi2') {
    const halfTicks = suite === 'spi1' ? 30 : 15;
    const {spi} = require(path.join(base,'protocols','serial'));
    const {compact} = require(path.join(base,'ev'));
    const {hex} = require(path.join(base,'lib','isa'));
    const {words} = compact(spi({mode:0,halfTicks}));
    copyImage('spi-target-mode0','target');
    fs.writeFileSync(path.join(tmp,'controller.hex'),words.map(hex).join('\n')+'\n');
    bench('tb_target',path.join(base,'protocols','target','tb_target.v'),
      ['-Ptb_target.C_WORDS='+words.length,'-Ptb_target.T_WORDS=18',
       '-Ptb_target.HALF='+halfTicks],tmp);
  } else throw Error('Choose images, pins, duplex, spi1 or spi2');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
