'use strict';
// A relay can send different bits to the two children. Branch paths have
// identical edge times, so siblings never need to know which path was taken.
const {assemble} = require('../../lib/isa');
const {schedule} = require('../program');

function compile(depth, op='grant', budget={}) {
  if (!Number.isInteger(depth) || depth<1 || depth>32) throw Error('depth must be 1..32');
  if (!['grant','prefix','prefix-or','prefix-and','prefix-xnor'].includes(op))
    throw Error('unsupported route operation');
  const {slot,width,turn,tail}=schedule(budget);
  const end=2*depth*slot+turn+tail;
  if (end>512) throw Error('schedule exceeds 512 clocks');
  const grant=op==='grant';
  const combine=(a,b)=> op==='prefix-or'||grant ? a|b :
    op==='prefix-and' ? a&b : op==='prefix-xnor' ? 1^a^b : a^b;
  const identity=+(op==='prefix-and'||op==='prefix-xnor');
  function program(h) {
    const up=h*slot, down=end-tail-up, root=h===depth;
    const lines=[];
    const add=inst=>lines.push(inst);
    function step(n,v=0,oe=0,extra='') {
      if (n>0) add(['step',n,v,oe].join(' ')+extra);
      else if (n!==0) throw Error('overlapping slots');
    }
    function send(left,right) {
      step(width,2*left+4*right,6);
      step(end-down-width);
      add('halt');
    }
    function evaluate(left,right,preferRight) {
      if (grant) {
        const pickRight=right && (preferRight || !left);
        const pickLeft=left && !pickRight;
        if (root) step(turn);
        else {
          step(width,left|right,1);
          step(down-up-width-1);
          // Every denied subtree can use the same final three words.
          add('branch 0 0 denied');
        }
        send(+pickLeft,+pickRight);
        return;
      }
      // Exclusive scan. The right child follows every bit in the left.
      if (root) {
        step(turn);
        send(identity,combine(identity,left));
      } else {
        step(width,combine(left,right),1);
        step(down-up-width-1);
        const label='prefix_one_'+left+right;
        add('branch 0 1 '+label);
        send(0,combine(0,left));
        add(label+':');
        send(1,combine(1,left));
      }
    }
    if (!h) {
      step(width,0,1,' lsb');
      step(down-width-1);
      step(tail+1,0,0,' lit 0 p0');
      add('halt');
    } else {
      step(up-(grant?3:2));
      if (grant) add('branch 3 1 prefer_right');
      for (const preferRight of grant?[0,1]:[0]) {
        if (preferRight) add('prefer_right:');
        add('branch 1 1 left_set_'+preferRight);
        for (const left of [0,1]) {
          if (left) add('left_set_'+preferRight+':');
          const label='right_set_'+preferRight+left;
          add('branch 2 1 '+label);
          evaluate(left,0,preferRight);
          add(label+':');
          evaluate(left,1,preferRight);
        }
      }
      if (grant && !root) {
        add('denied:');
        send(0,0);
      }
    }
    return lines.join('\n')+'\n';
  }
  const sources=Array.from({length:depth+1},(_,h)=>program(h));
  const images=sources.map(s=>assemble(s));
  if (images.some(a=>a.length>64)) throw Error('image exceeds 64 words');
  return {depth,op,images,sources};
}
module.exports={compile};
