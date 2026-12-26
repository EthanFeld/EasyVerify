'use strict';
const {assemble} = require('../../lib/isa');

// Leaves vote on P0. Three leaves per shard, one coordinator per shard.
// Above them a binary AND tree returns the global permission on the same wires.
function compile(depth=40) {
  if (!Number.isInteger(depth) || depth<1 || depth>40) throw Error('depth must be 1..40');
  const top=depth+1, slot=10, width=9, turn=2, tail=1;
  const end=2*slot*top+turn+tail;
  function program(height) {
    const lines=[], add=s=>lines.push(s);
    const up=slot*height, down=end-tail-up, root=height===top;
    function idle(ticks) {
      if (ticks<0) throw Error('schedule overlap');
      while (ticks>0) {
        const n=Math.min(ticks,512);
        add('step '+n+' 0 0');
        ticks-=n;
      }
    }
    const oe=height===1 ? 14 : 6;
    function send(mask) {
      add('step '+width+' '+(mask<<1)+' '+oe);
      idle(end-down-width);
      add('halt');
    }
    function report(accept,mask) {
      if (root) {
        idle(turn);
        send(accept ? mask : 0);
      } else {
        add('step '+width+' '+accept+' 1');
        idle(down-up-width-1);
        add('branch 0 0 denied');
        send(mask);
      }
    }
    if (!height) {
      add('step '+width+' 0 1 lsb');
      idle(down-width-1);
      add('step '+(tail+1)+' 0 0 lit 0 p0');
      add('halt');
    } else {
      idle(up-(height===1 ? 3 : 2));
      add('branch 1 1 first');
      for (const a of [0,1]) {
        if (a) add('first:');
        add('branch 2 1 second_'+a);
        for (const b of [0,1]) {
          if (b) add('second_'+a+':');
          if (height!==1) report(a&b,3);
          else {
            // Two equal votes settle the result. Still read P3 to balance
            // every path. When all are ready, P1 and P2 win the tie.
            const label='third_'+a+b;
            add('branch 3 1 '+label);
            if (a!==b) report(0,0);
            add(label+':');
            report(a|b, a+2*b+(a!==b ? 4 : 0));
          }
        }
      }
      if (!root) {
        add('denied:');
        send(0);
      }
    }
    return lines.join('\n')+'\n';
  }
  const sources=Array.from({length:top+1},(_,h)=>program(h));
  const images=sources.map(assemble);
  return {depth,images,sources,period:end+1};
}
module.exports={compile};
