'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {step,wait,branch,loop,halt}=require('../lib/isa');
const {simulate}=require('../lib/sim');
const {analyze,validateImage}=require('./analyze');

const pair={paired:true,lane:1};
const limits=t=>t && [t.minCycles,t.maxCycles];
const codes=a=>a.warnings.map(x=>x.code);
const drive=step(1,1,1), release=step(1,0,0);

for (const words of [
  [],Array(65).fill(halt),[undefined,halt],[0x100000000,halt],[-1,halt],[0.1,halt],
  [0],[halt+1,halt],[wait(0,1,1)+0x10000,halt],[branch(0,0,2),halt],
  [branch(0,0,0)+64,halt],[0x50000,halt],[0x2000,halt],
  [loop(release,2,3),halt],[loop(drive,1,2),loop(release,2,2),halt],
  [branch(0,0,2),drive,loop(release,2,2),halt]
]) assert.throws(()=>validateImage(words));
for (const w of [step(1,0,4),step(1,0,8),step(1,0,0,0,0,3),wait(2,0,3),branch(3,1,0)]) {
  // Pairing rules apply to dead code too, before loading either engine.
  validateImage([halt,w,halt]);
  assert.throws(()=>validateImage([halt,w,halt],pair),/P0\/P1 at PC 1/);
}
for (const options of [{paired:0},{lane:1},{...pair,lane:2},{clockHz:0},{clockHz:Infinity}])
  assert.throws(()=>analyze([halt],options));
assert.equal(analyze(Array(63).fill(release).concat(halt)).freeWords,0);
const mux=analyze([step(1,15,2,3,0,1),step(1,0,1,1),step(1,0,1,2),
  wait(1,1,1),branch(1,0,5),halt],pair);
assert.deepEqual(mux.pins,{read:[2,3],drive:[2,3],openDrain:[2],sample:[2],wait:[3],
  branch:[3],tx:[2],literal:[3],lsb:[2],msb:[2],held:[2]});
assert.deepEqual(analyze([step(1,15,0,1),halt],pair).pins.drive,[]);
assert.deepEqual(analyze([step(1,15,0,3),halt],pair).pins.drive,[2]);
assert.deepEqual(analyze([step(1,0,0,3),halt],pair).pins.held,[2]);
console.log('PASS word validation, paired pin restrictions, TX mux and dynamic open-drain enables');

// Exhaust all P0 input sequences up to the given independent cycle limit.
// These cases use only P0 and read the interpreter's individual outcomes.
function compare(words,maxTicks) {
  const good=[], bad=[], held=new Set();
  for (let bits=0;bits<2**maxTicks;bits++) {
    const t=simulate(words,0,i=>bits>>i&1,maxTicks);
    (t.fault ? bad : good).push(t.cycles);
    if (t.fault) assert.equal(t.oe.at(-1),0);
    else if (t.oe.at(-1)&1) held.add(0);
  }
  const extrema=a=>a.length ? [Math.min(...a),Math.max(...a)] : null;
  const r=analyze(words);
  assert.deepEqual(limits(r.timing.halt),extrema(good));
  assert.deepEqual(limits(r.timing.timeout),extrema(bad));
  assert.deepEqual(r.pins.held,[...held]);
  assert(r.timing.bounded);
}
compare([wait(0,0,2),loop(step(2,0,0),2,3),halt],13);
compare([branch(0,1,4),wait(0,1,3),drive,halt,release,wait(0,0,2),halt],6);
compare([wait(0,1,1),step(2,1,1),wait(0,0,2),loop(release,4,2),halt],13);
compare([branch(0,1,2),halt,branch(0,1,1),halt],3); // Back edge into a HALT
compare([drive,branch(0,1,3),release,halt],4);
const long=analyze([wait(0,0,65536),loop(step(512,0,0),2,16),halt],{clockHz:1000000});
assert.deepEqual(limits(long.timing.halt),[16*513+1,16*(65536+512)+1]);
assert.deepEqual(limits(long.waits[0].timeout),[65536,15*(65536+512)+65536]);
assert.equal(long.timing.halt.maxCycles,long.timing.halt.maxUs);
assert.deepEqual(long.repeats,[{firstPc:0,pc:1,trips:16}]);
console.log('PASS scheduling extrema against 16,472 synchronized input traces and 16-trip deadline bounds');

const dead=analyze([halt,branch(2,1,1),wait(0,1,6),drive,halt]);
assert.deepEqual(dead.reachable,[0]);
assert.deepEqual(dead.unreachable,[1,2,3,4]);
assert.deepEqual(dead.cyclePcs,[]);
assert.deepEqual(dead.pins.read,[]);
assert.deepEqual(dead.pins.drive,[]);
assert.deepEqual(codes(dead),['unreachable']);
const cycle=analyze([wait(0,1,7),branch(0,1,1),halt]);
assert(!cycle.timing.bounded);
assert.deepEqual(cycle.cyclePcs,[1]);
assert.deepEqual(limits(cycle.timing.timeout),[7,7]); // Only before entering the cycle
assert.deepEqual(limits(cycle.timing.halt),[3,null]);
assert.equal(cycle.timing.halt.maxUs,null);
assert.deepEqual(codes(cycle),['branch-cycle','wait-timeout']);
const late=analyze([branch(0,0,3),drive,branch(0,0,0),wait(0,1,2),halt]);
assert.deepEqual(late.cyclePcs,[0,1,2]);
assert.deepEqual(late.pins.held,[0]);
assert.deepEqual(limits(late.timing.timeout),[3,null]);
assert.deepEqual(limits(late.timing.halt),[3,null]);
const retained=analyze([branch(0,1,3),drive,branch(0,1,0),halt]);
assert.deepEqual(retained.pins.held,[0]);
const revisit=analyze([branch(0,1,4),drive,branch(0,1,0),release,halt]);
assert.deepEqual(revisit.pins.held,[0]); // Exit after a lap retains the last drive.
assert.deepEqual(revisit,JSON.parse(JSON.stringify(revisit)));
console.log('PASS unreachable code, finite timeout before a cycle and late exits with retained drivers');

const dir=path.join(__dirname,'../protocols/images');
const manifest=require('../protocols/images/manifest.json');
const images={};
for (const {image,pairable,words} of manifest) {
  const bytes=fs.readFileSync(path.join(dir,image));
  const code=Array.from({length:bytes.length/4},(_,i)=>bytes.readUInt32LE(i*4));
  assert.equal(analyze(code).words,words);
  if (pairable) images[image]=analyze(code,pair);
  else assert.throws(()=>analyze(code,pair),/P0\/P1/);
}
const tx=images['uart-tx-115200.bin'], rx=images['uart-rx-115200.bin'];
assert.deepEqual(limits(tx.timing.halt),[5732,5732]);
assert.deepEqual(tx.pins.held,[2]);
assert.deepEqual(limits(rx.timing.halt),[4952,136022]);
assert.deepEqual(limits(rx.timing.timeout),[262,136021]);
assert.deepEqual(rx.pins.read,[3]);
const tree=require('../cluster/quorum/program').compile(40);
for (const image of tree.images) {
  const a=analyze(image);
  assert.deepEqual(limits(a.timing.halt),[tree.period,tree.period]);
  assert.deepEqual(a.warnings,[]);
}
console.log('PASS',manifest.length,'packaged images and',tree.images.length,'fixed-time quorum roles');

// Optional CPython cross-check. Exchange the same bytes for both modes so
// that valid one-bit variations are included alongside malformed images.
if (process.argv.includes('--host')) {
  const {execFileSync}=require('node:child_process');
  const corpus=[];
  for (const {image} of manifest) {
    const bytes=fs.readFileSync(path.join(dir,image));
    for (let bit=-1;bit<bytes.length*8;bit++) {
      const raw=Buffer.from(bytes);
      if (bit>=0) raw[bit>>3]^=1<<(bit&7);
      const words=Array.from({length:raw.length/4},(_,i)=>raw.readUInt32LE(4*i));
      const results=[false,true].map(paired=>{
        try { validateImage(words,{paired}); return true; }
        catch { return false; }
      });
      corpus.push([raw.toString('hex'),results]);
    }
  }
  const script=`import sys, json
from easyverify import validate
for image, expected in json.load(sys.stdin):
    for paired, allowed in enumerate(expected):
        try:
            validate(bytes.fromhex(image), bool(paired))
            accepted = True
        except ValueError:
            accepted = False
        if accepted != allowed:
            raise RuntimeError((image, paired, accepted, allowed))`;
  execFileSync(process.env.PYTHON || 'python3',['-B','-c',script],{
    cwd:path.join(__dirname,'../host'),windowsHide:true,input:JSON.stringify(corpus)
  });
  console.log('PASS',corpus.length*2,'image-validation decisions against the Python host');
}
