'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {compile} = require('../../cluster/route/program');
const {prove} = require('../../cluster/route/proof');
const {trace} = require('../../cluster/proof');

const tree = compile(6, 'grant');
const proof = prove(tree);
assert.deepEqual([proof.leaves, proof.nodes, proof.period, proof.localCases,
  proof.cyclicServiceBoundRows, proof.phase.offset], [64,127,97,92,64,-5]);

// Load the exact scripts shipped to the browser. No server or DOM package.
const page = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
assert.doesNotMatch(page,/<(?:script|img|link)\b[^>]*(?:src|href)=|\bfetch\(|@import/i);
const scripts = [...page.matchAll(/<script id="(\w+)">([\s\S]*?)<\/script>/g)];
assert.deepEqual(scripts.map(s=>s[1]), ['model','app']);
const ui = new Map();
function element() {
  return {children:[], appendChild(b){this.children.push(b);},
    setAttribute(k,v){this[k]=v;}};
}
for (const [,id] of page.matchAll(/ id="(\w+)"/g)) {
  assert(!ui.has(id),id);
  ui.set(id,element());
}
const get = id=>ui.get(id);
let tick;
const env = vm.createContext({
  document:{getElementById:get,createElement:element},
  setInterval(fn){tick=fn; return 1;}, clearInterval(){tick=null;}
});
vm.runInContext(scripts[0][2],env);
const {route,experiment,accept,preview} = env;

// Decode the actual seven role images. trace() packs P3:P1:P2:P0 in
// bits 3..0 and reports P1 and P2 as masks 2 and 4 respectively.
const roles = tree.images.map((words,h)=>Array.from({length:!h?4:16},
  (_,bits)=>trace(words,proof.levels[h].role,bits,h!==0)));
function compare(asks,p) {
  const r=route(asks,p);
  let best=null;
  for (let i=0;i<64;i++)
    if (asks[i] && (best===null || (i^p)<(best^p))) best=i;
  assert.equal(r.winner,best);
  assert.equal(r.phase,p);
  assert.equal(r.path.length,best===null?0:6);
  const pending=[], cases=[];
  for(let i=0;i<64;i++) pending[i+64]=roles[0][2*asks[i]].upValue;
  for(let i=63;i>=1;i--) {
    const h=6-Math.floor(Math.log2(i));
    cases[i]=8*((p>>(h-1))&1)+4*pending[2*i]+2*pending[2*i+1];
    pending[i]=i===1 ? +(best!==null) : roles[h][cases[i]].upValue;
    assert.equal(+r.pending[i],pending[i]);
  }
  const permit=[0,1];
  for(let i=1;i<=63;i++) {
    const h=6-Math.floor(Math.log2(i));
    const output=roles[h][cases[i]+permit[i]].downValue;
    permit[2*i]=(output>>1)&1;
    permit[2*i+1]=(output>>2)&1;
    if (permit[i] && pending[i]) {
      const step=r.path[6-h];
      assert.equal(step.bit,h-1);
      assert.equal(step.node,2*i+permit[2*i+1]);
      assert.equal(step.right,permit[2*i+1]);
      assert.equal(step.fallback,step.right!==((p>>(h-1))&1));
    }
  }
  for(let i=0;i<64;i++) assert.equal(permit[64+i],+(best===i));
}
const ids=Array.from({length:64},(_,i)=>i);
let seed=0x81345;
function random(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed;}
const masks=[ids.map(()=>false), ids.map(()=>true),
  ...ids.map(j=>ids.map(i=>i===j)), ...ids.map(j=>ids.map(i=>i!==j)),
  ...ids.map(()=>ids.map(()=>random()<0x50000000))];
for(const mask of masks) for(const p of ids) compare(mask,p);
console.log('PASS',64*masks.length,'trees against firmware and XOR ranking');

// The invariant permits arbitrary competing requests at every transition.
for(const watch of ids) {
  const s=experiment(0,watch,ids.map(()=>true));
  for(let n=0;n<512;n++) {
    s.asks=ids.map(i=>i===watch || random()>=0x80000000);
    accept(s,1);
    assert(s.rotating.misses <= ((preview(s,false).phase-watch-1)&63));
  }
}
console.log('PASS rotating service invariant over 32,768 changing request vectors');

vm.runInContext(scripts[1][2],env);
const click=id=>get(id).onclick();
const text=id=>String(get(id).textContent);
const check=(count,phase,winner)=>{
  assert.deepEqual(['count','phase','winner'].map(text),[count,phase,winner].map(String));
};
check(63,63,63);
click('accept');
check(64,0,0);
assert.match(text('movingStat'),/1 won .* 0 missed/);
assert.match(text('stuckStat'),/0 won .* 64 missed/);
assert.match(get('stuck').innerHTML,/class="late"/);
click('none');click('accept');
check(65,1,'Idle');
assert.match(text('stuckStat'),/0 missed/);
click('freeze');check(65,0,'Idle');
click('sparse');check(65,0,2);
assert.match(get('steps').innerHTML,/fallback/);
get('grid').children[0].onclick();
check(65,0,0);
get('start').value='31';get('start').oninput();
get('watch').value='3';get('watch').onchange();
click('all');check(0,31,31);
click('rotate');click('batch');check(64,31,31);
click('run');tick();click('run');assert.equal(tick,null);
check(65,32,32);
click('reset');check(0,31,31);
click('tight');check(63,63,63);
console.log('PASS offline controls, pause, fallback, idle, last chance and starvation');
