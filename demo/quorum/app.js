'use strict';
const {compile}=modules.program, {prove}=modules.proof, {trial}=modules.trial;
const el=id=>document.getElementById(id);
const show=(id,s)=>el(id).textContent=s;
const fmt=n=>n.toLocaleString('en-US');
const bits=n=>n.toString(2).padStart(3,'0');
const x=d=>44+382*(d-1)/39, y=n=>183-11*Math.log10(n);
const point=(d,n)=>x(d)+','+y(n);
const curve=f=>'M'+Array.from({length:40},(_,i)=>point(i+1,f(i+1))).join(' L');
el('flatline').setAttribute('d',curve(d=>36*2**d-12));
el('sharedline').setAttribute('d',curve(d=>8*d+16));
let mode='healthy';
const modes=['healthy','loss','bug'];
function render() {
  const d=Number(el('depth').value), tree=compile(d);
  const start=performance.now(), p=prove(tree), elapsed=performance.now()-start;
  const {before,after}=trial(p).pairs[0];
  const row=mode==='loss' ? after : before;
  let left=row.distant.grantMask, right=row.changed.grantMask, grants=row.grants;
  let verdict='Proved · all shards qualify';
  let story='Every shard grants two ready replicas permission. If all three are ready, the two lowest indices win. The rightmost bit is replica zero.';
  if (mode==='loss') {
    verdict='Proved · global veto';
    story='The last shard lost one of its two ready votes. Shard zero still has the same voters, yet the root now withholds all '+fmt(before.grants)+' grants.';
  }
  if (mode==='bug') {
    const root=tree.images.at(-1);
    const pc=root.findIndex(w=>w>>>30===0 && (w>>>22&15)===6 && (w>>>26&15)===6);
    root[pc]^=1<<28;
    let rejected=false;
    try { prove(tree); } catch(e) {
      if (!/wrong grant/.test(e.message)) throw e;
      rejected=true;
    }
    if (!rejected) throw Error('damaged root accepted');
    // Both subtrees reported success. Execute the changed root on that input.
    const drives=modules['../proof'].trace(root,'root',6).downValue;
    if (!(drives&2)) left=0;
    if (!(drives&4)) right=0;
    grants=p.shards*(Number(!!left)+Number(!!right));
    verdict='Rejected · split decision';
    story='Bit 28 of root instruction '+pc+' changed. The left half proceeds while the right half loses '+fmt(p.shards)+' grants. The program still finishes on time.';
  }
  for (const name of modes) el(name).setAttribute('aria-pressed',String(mode===name));
  el('panel').dataset.mode=mode;
  show('depthlabel',d+'  ·  '+fmt(p.shards)+' shards');
  show('grants',fmt(grants));
  show('population','out of '+fmt(p.replicas)+' replicas');
  show('verdict',verdict);
  show('story',story);
  show('first',bits(row.distant.votes)+' → '+bits(left));
  show('last',bits(row.changed.votes)+' → '+bits(right));
  show('lastname','Shard '+fmt(row.changed.shard));
  show('bits',fmt(p.voteBits));
  show('nodes',fmt(p.nodes));
  show('images',p.rolesChecked);
  show('links',p.linksChecked);
  show('ticks',p.period);
  show('count','Original passed · '+(elapsed<0.01 ? '<0.01' : elapsed.toFixed(2))+' ms');
  show('comparison',fmt(p.flatCases)+' checks if repeated for every node. Reusing each height’s proof takes '+p.localCases+' checks.');
  el('cursor').setAttribute('d','M'+x(d)+' 18V183');
  for (const [id,n] of [['flatdot',p.flatCases],['shareddot',p.localCases]]) {
    el(id).setAttribute('cx',x(d));
    el(id).setAttribute('cy',y(n));
  }
}
el('depth').oninput=render;
el('recheck').onclick=render;
for (const name of modes) el(name).onclick=()=>{mode=name; render();};
render();
