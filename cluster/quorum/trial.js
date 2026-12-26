'use strict';
const assert=require('node:assert/strict');

// Each address bit XORs a two-bit value into the stripe. The low two
// bits use 1 and 2, so every four consecutive aligned addresses get
// all four masks. Bits 2..6 distinguish the 32 healthy input vectors.
function coefficient(d,pair) {
  return d>=3 && d<=7 && (pair>>(d-3)&1) ? 3 : d%2 ? 1 : 2;
}
function stripe(index,pair) {
  let s=0, d=1;
  while (index) {
    if (index%2) s^=coefficient(d,pair);
    index=Math.floor(index/2);
    d++;
  }
  return s;
}

// Compute the same two passes as the materialized replay on a DAG of
// identical input subtrees. The one distinguished path is never merged
// with its peers. Every edge uses a table recovered from a binary trace.
function evaluate(proof,pair,fail) {
  const {depth,levels,shards}=proof, masks=[3,5,6,7];
  const target=Math.floor((31-pair)*(shards-1)/31);
  const phase=stripe(target,pair)^(pair%3);
  const leaf=levels[0].table, memo=new Map();
  function up(d,base,s) {
    const size=2**d, special=base<=target && target<base+size;
    const key=d*8+2*s+Number(special);
    if (memo.has(key)) return memo.get(key);
    const node={table:levels[d+1].table,root:d===depth,answers:[]};
    if (!d) {
      let votes=masks[s^phase];
      if (special && fail) votes&=votes-1; // clear exactly one ready bit
      node.votes=votes;
      node.input=0;
      for (let i=0;i<3;i++) node.input|=leaf[2*(votes>>i&1)].up<<i;
    } else {
      node.left=up(d-1,base,s);
      node.right=up(d-1,base+size/2,s^coefficient(d,pair));
      node.input=node.left.up | (node.right.up<<1);
    }
    if (!node.root) node.up=node.table[2*node.input].up;
    memo.set(key,node);
    return node;
  }
  function down(node,permit) {
    if (node.answers[permit]) return node.answers[permit];
    const {table,input,root,left,right,votes}=node;
    const out=table[root ? input : 2*input+permit].down;
    let result;
    if (left) {
      const a=down(left,out&1), b=down(right,out>>1);
      result={grants:a.grants+b.grants,underQuorum:a.underQuorum+b.underQuorum,
        covered:a.covered+b.covered,ready:a.ready+b.ready};
    } else {
      let rx=0, ready=0;
      for (let i=0;i<3;i++) {
        const tx=votes>>i&1;
        ready+=tx;
        rx|=leaf[2*tx+(out>>i&1)].down<<i;
      }
      assert.equal(rx,fail ? 0 : votes===7 ? 3 : votes,'wrong replica permission');
      result={grants:(rx&1)+(rx>>1&1)+(rx>>2),underQuorum:+(ready<2),covered:1,ready};
    }
    node.answers[permit]=result;
    return result;
  }
  const root=up(depth,0,0), result=down(root,0);
  // Read a specific endpoint through the actual returned messages.
  function endpoint(id) {
    let n=root, permit=0;
    for (let d=depth;d>0;d--) {
      const side=Math.floor(id/2**(d-1))%2;
      const out=n.table[n.root ? n.input : 2*n.input+permit].down;
      permit=out>>side&1;
      n=side ? n.right : n.left;
    }
    const grantMask=n.table[2*n.input+permit].down;
    assert.equal(grantMask,permit ? n.votes===7 ? 3 : n.votes : 0);
    return {shard:id,votes:n.votes,grantMask};
  }
  assert.equal(result.covered,shards);
  assert.equal(result.underQuorum,+fail);
  assert.equal(result.grants,fail ? 0 : 2*shards);
  if (depth>=2) assert.equal(result.ready,shards*9/4-Number(fail));
  return {...result,subtrees:memo.size,changed:endpoint(target),distant:endpoint(shards-1-target)};
}

function trial(proof) {
  const pairs=[];
  for (let i=0;i<32;i++) {
    const before=evaluate(proof,i,false), after=evaluate(proof,i,true);
    const delta=before.changed.votes^after.changed.votes;
    assert.ok(delta && !(delta&(delta-1)));
    assert.equal(before.ready-after.ready,1);
    assert.equal(before.distant.votes,after.distant.votes);
    assert.ok(before.distant.grantMask && !after.distant.grantMask);
    pairs.push({before,after});
  }
  return {pairs,distinctTargets:new Set(pairs.map(x=>x.before.changed.shard)).size,
    maxSubtrees:Math.max(...pairs.flatMap(x=>[x.before.subtrees,x.after.subtrees]))};
}
module.exports={trial};
