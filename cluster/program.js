'use strict';
// Build one loadable image per height. There is no cluster opcode.
const {compact} = require('../ev');

// Worst-case sampling and direction-change budgets in integer clocks.
// The checker infers actual intervals from the image independently.
function schedule({minDelay=3, maxDelay=5, skew=1, margin=0} = {}) {
  if (![minDelay,maxDelay,skew,margin].every(n => Number.isInteger(n) && n >= 0 && n <= 64)
      || minDelay < 3 || minDelay > maxDelay) throw Error('invalid timing budget');
  const slot = maxDelay + skew + margin + 2;
  const width = slot - minDelay + skew + margin;
  const turn = Math.max(0, width + skew + 1 + margin - slot);
  const tail = Math.max(0, width + skew + margin - slot, width + 1 - slot);
  return {slot, width, turn, tail};
}

function source(depth, height, op, {slot,width,turn,tail}) {
  const lines = [];
  const add = s => lines.push(s);
  const idle = clocks => add('step ' + clocks + ' 0 0');
  const end = 2 * slot * depth + turn + tail;
  if (end > 512) throw Error('schedule exceeds the single-STEP timing profile (512 clocks)');
  const up = slot * height, down = end - tail - up;
  const root = height === depth;
  if (!height) {
    add('step ' + width + ' 0 1 lsb');
    idle(down - width - 1);
    add('step ' + (tail + 1) + ' 0 0 lit 0 p0');
    add('halt');
  } else {
    // Branches hold all pad latches. Every path is balanced, including
    // the return path. Separate HALTs avoid inventing an unconditional JMP.
    function broadcast(bit) {
      add('step ' + width + ' ' + (bit ? 6 : 0) + ' 6');
      idle(end - down - width);
      add('halt');
    }
    function combine(left, right) {
      const bit = typeof op === 'number' ? (op >> (2*left + right)) & 1 :
        op === 'xor' ? left ^ right : op === 'or' ? left | right : left & right;
      if (root) {
        if (turn) idle(turn);
        return broadcast(bit);
      }
      add('step ' + width + ' ' + bit + ' 1');
      idle(down - up - width - 1);
      const label = 'return_' + left + right;
      add('branch 0 1 ' + label);
      broadcast(0);
      add(label + ':');
      broadcast(1);
    }
    idle(up - 2);
    add('branch 1 1 left_one');
    for (const left of [0,1]) {
      if (left) add('left_one:');
      add('branch 2 1 right_one_' + left);
      combine(left, 0);
      add('right_one_' + left + ':');
      combine(left, 1);
    }
  }
  return lines.join('\n') + '\n';
}

function compile(depth, op = 'xor', budget) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 32) throw Error('depth must be 1..32');
  const custom = typeof op === 'string' && /^lut-[0-9a-f]+$/.test(op) && op.length === 4+depth;
  if (!custom && !['and','or','xor','ready'].includes(op)) throw Error('unknown operation');
  if (op === 'ready' && depth < 3) throw Error('ready requires two or more groups of four');
  const images = [], sources = [], timing = schedule(budget);
  for (let h = 0; h <= depth; ++h) {
    const gate = custom && h ? parseInt(op[h+3],16) :
      op === 'ready' ? (h <= 2 ? 'or' : 'and') : op;
    const program = source(depth, h, gate, timing);
    sources.push(program);
    images.push(compact(program).words);
  }
  return {depth, op, images, sources};
}

module.exports = {compile, schedule};
