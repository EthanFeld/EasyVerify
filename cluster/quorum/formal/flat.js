'use strict';
// One miter with every replica vote independent. This baseline shares
// only the decoded image tables. It assumes no subtree invariants.
const assert=require('node:assert/strict');
const {spawnSync,execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const {compile}=require('../program');
const {table}=require('../replay');

// Translate a table's output bit to a Boolean expression. Bit 0 of the
// index corresponds to args[0]. Collapse redundant branches and constants.
function expr(args,values,bit=0) {
  function build(k,index) {
    if (k===args.length) return values[index]>>bit&1 ? 'true' : 'false';
    const lo=build(k+1,index), hi=build(k+1,index+(1<<k)), x=args[k];
    if (lo===hi) return lo;
    if (lo==='false') return hi==='true' ? x : '(and '+x+' '+hi+')';
    if (hi==='true') return '(or '+x+' '+lo+')';
    if (hi==='false') return lo==='true' ? '(not '+x+')' : '(and (not '+x+') '+lo+')';
    if (lo==='true') return '(or (not '+x+') '+hi+')';
    return '(ite '+x+' '+hi+' '+lo+')';
  }
  return build(0,0);
}

function formula(depth,damaged=false) {
  assert(Number.isInteger(depth) && depth>=1 && depth<=12,'flat depth must be 1..12');
  const {images,period}=compile(depth);
  const top=depth+1, shards=2**depth, replicas=3*shards;
  if (damaged) {
    const pc=images[top].findIndex(w=>w>>>30===0 && (w>>>22&15)===6 && (w>>>26&15)===6);
    assert(pc>=0);
    images[top][pc]^=1<<28;
  }
  const tables=images.map((words,h)=>table(words,h,top,period));
  const lines=['(set-logic QF_BV)'];
  function wire(name,body) {
    lines.push('(declare-const '+name+' Bool)','(assert (= '+name+' '+body+'))');
    return name;
  }
  const input=Array.from({length:replicas},(_,i)=>{
    lines.push('(declare-const v'+i+' Bool)');
    return 'v'+i;
  });
  // Construct distinct upward and downward messages on every edge.
  const children=[input.map(x=>[x])];
  let up=input.map((x,i)=>wire('u0_'+i,expr([x],tables[0].up)));
  for (let h=1;h<=top;h++) {
    const n=h===1 ? 3 : 2;
    children[h]=Array.from({length:up.length/n},(_,i)=>up.slice(i*n,i*n+n));
    if (h<top) up=children[h].map((xs,i)=>wire('u'+h+'_'+i,expr(xs,tables[h].up)));
  }
  let back=['false']; // Index slot 0 in the root table has no parent.
  for (let h=top;h>=0;h--) {
    const next=[], n=h===0 ? 1 : h===1 ? 3 : 2;
    for (const [i,xs] of children[h].entries()) {
      for (let k=0;k<n;k++) next.push(wire('d'+h+'_'+next.length,
        expr([back[i],...xs],tables[h].down,k)));
    }
    back=next;
  }
  assert.equal(back.length,replicas);
  // Independent direct spec. Any two votes suffice and replica 2 is
  // selected only when the first two aren't both ready.
  const quorums=[], wrong=[];
  for (let i=0;i<replicas;i+=3) {
    const [a,b,c]=input.slice(i,i+3);
    quorums.push(`(or (and ${a} ${b}) (and ${b} ${c}) (and ${c} ${a}))`);
  }
  wire('release_all','(and '+quorums.join(' ')+')');
  for (let i=0;i<replicas;i++) {
    const guard=i%3===2 ? ` (not (and ${input[i-2]} ${input[i-1]}))` : '';
    wrong.push(`(xor ${back[i]} (and release_all ${input[i]}${guard}))`);
  }
  lines.push('(assert (or '+wrong.join(' ')+'))','(check-sat)','');
  return lines.join('\n');
}

function measure(depth,damaged) {
  const start=performance.now(), input=formula(depth,damaged), built=performance.now();
  const z3=spawnSync('z3',['-in','-smt2'],{input,encoding:'utf8',timeout:10000,windowsHide:true});
  const end=performance.now(), timeout=z3.error?.code==='ETIMEDOUT';
  if (z3.error && !timeout) throw z3.error;
  const outcome=timeout ? 'timeout' : z3.stdout.trim();
  if (!timeout || damaged) {
    assert.equal(z3.status,0,z3.stderr || z3.stdout);
    assert.equal(outcome,damaged ? 'sat' : 'unsat');
  }
  return {depth,shards:2**depth,nodes:5*2**depth-1,votes:3*2**depth,damaged,
    bytes:Buffer.byteLength(input),buildMs:+(built-start).toFixed(3),
    z3ProcessMs:+(end-built).toFixed(3),outcome};
}

if (require.main===module) {
  const args=process.argv.slice(2);
  if (args[0]==='--smt') process.stdout.write(formula(Number(args[1]),args.includes('--damaged')));
  else {
    const z3=execFileSync('z3',['--version'],{encoding:'utf8',windowsHide:true}).trim();
    const cases=[measure(3,true)];
    for (const depth of args.length ? args.map(Number) : [3,6,9,12]) {
      const row=measure(depth,false);
      cases.push(row);
      if (row.outcome==='timeout' || row.z3ProcessMs>=5000) break;
    }
    console.log(JSON.stringify({z3,rows:1,cases},null,2));
  }
}
module.exports={formula,measure};
