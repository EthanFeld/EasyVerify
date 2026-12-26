'use strict';
// Independent of the compiler, simulator and schedule generator. Check the
// actual 32-bit images. A STEP is one interval even if it lasts 512 clocks.
const truth = new Map([['and', 0b1000], ['or', 0b1110], ['xor', 0b0110]]);
function requireThat(ok, reason) { if (!ok) throw Error(reason); }
const uint = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;

function validate(words, role) {
  requireThat(Array.isArray(words) && words.length > 0 && words.length <= 64 &&
    words.at(-1) === 0xc0000000, 'invalid image length or last HALT');
  for (let pc = 0; pc < words.length; pc++) {
    const w = words[pc];
    requireThat(uint(w, 0xffffffff), 'invalid instruction at ' + pc);
    const op = w >>> 30;
    if (op === 0) {
      const mode = w >>> 20 & 3, sample = w >>> 16 & 7;
      requireThat(!(w & 0x8fe00) && (mode === 0 || (role === 'leaf' && mode === 1)) &&
        (sample === 0 || (role === 'leaf' && sample === 1)), 'unsupported STEP at ' + pc);
    } else if (op === 2) {
      requireThat(!(w & 0x07ffffc0) && (w & 63) > pc && (w & 63) < words.length,
        'invalid or non-forward branch at ' + pc);
    } else requireThat(w === 0xc0000000, 'WAIT or malformed HALT at ' + pc);
  }
}

// A path must consume exactly the prescribed inputs once and in order.
// The arbitrary return bit is independent even if a specific reduction
// could never give that combination. No sample of an idle bus is assumed.
function trace(words, role, bits, priority=false) {
  const leaf = role === 'leaf', root = role === 'root';
  const coordinator = role === 'coordinator';
  const order = leaf ? [0] : root ? [1, 2] : coordinator ? [1, 2, 3, 0] : [1, 2, 0];
  if (priority) order.unshift(3);
  const reads = [], pulses = [];
  const returning = bits & 1;
  let pc = 0, tick = 0, active = null, rx = 0;
  function read(pin, sample) {
    requireThat(sample === leaf && pin === order[reads.length], 'missing, extra or reordered pin read');
    reads.push(tick);
    return bits >> [0,2,1,3][pin] & 1;
  }
  for (;;) {
    const w = words[pc++];
    if (w >>> 30 === 3) {
      requireThat(!active, 'HALT leaves pads driven across rows');
      break;
    }
    if (w >>> 30 === 2) {
      if (read(w >>> 28 & 3, false) === (w >>> 27 & 1)) pc = w & 63;
      tick++;
      continue;
    }
    if (w >>> 16 & 7) rx = read(0, true);
    const oe = w >>> 22 & 15;
    let value = w >>> 26 & 15;
    if (w >>> 20 & 1) value = (value & 14) | (bits >> 1 & 1);
    if (active) active.end = tick;
    if (oe) {
      active = {oe, value:value & oe, start:tick};
      pulses.push(active);
    } else active = null;
    tick += (w & 511) + 1;
  }
  requireThat(reads.length === order.length, 'missing read');
  // Keep the two child reads at indices zero and one for the link checks.
  const control = priority ? {phaseRead:reads.shift()} : {};
  requireThat(pulses.length === (root || leaf ? 1 : 2), 'unexpected drive count');
  const up = root ? null : pulses[0], down = leaf ? null : pulses.at(-1);
  if (up) {
    requireThat(up.oe === 1 && (!leaf || up.value === bits >> 1), 'wrong upward vote or pin');
    if (!leaf) requireThat(up.start > reads.at(-2) && up.end <= reads.at(-1), 'noncausal upward phase');
  }
  if (down) {
    requireThat(down.oe === (coordinator ? 14 : 6), 'wrong broadcast or pin');
    requireThat(down.start > reads.at(-1), 'broadcast before input');
  } else requireThat(rx === returning && reads[0] >= up.end, 'wrong leaf readback phase');
  const span = p => p && [p.start, p.end];
  return {upValue:up?.value, downValue:down?.value,
    timing:{period:tick+1, reads, ...control, up:span(up), down:span(down)}};
}

function path(words, role, table, bits) {
  const {upValue,downValue,timing}=trace(words,role,bits);
  const result = table >>> (bits >> 1) & 1;
  if (role==='relay') requireThat(upValue===result, 'wrong upward vote or pin');
  if (role!=='leaf') requireThat(downValue===(role==='root' ? result : bits&1)*6, 'wrong broadcast or pin');
  return timing;
}

function summarize(words, role, table) {
  const cases = role === 'relay' ? 8 : 4;
  let summary;
  for (let i = 0; i < cases; i++) {
    const bits = role === 'root' ? i * 2 : i;
    let current;
    try { current = path(words, role, table, bits); }
    catch (e) { throw Error(role + ' input ' + bits.toString(2).padStart(3,'0') + ' — ' + e.message); }
    if (i) requireThat(JSON.stringify(current) === JSON.stringify(summary), 'input-dependent timing');
    else summary = current;
  }
  return {...summary, cases};
}

// A read at receiver-local r looks back to some time in this interval
// in the sender's timeline. All times are integer edge indices.
function link(child, parent, side, {minDelay, maxDelay, skew, margin}) {
  requireThat(child.period === parent.period, 'different row periods');
  function window([a,b], r, direction) {
    const earliest = r - skew - maxDelay, latest = r + skew - minDelay;
    const slack = Math.min(earliest - a, b - 1 - latest);
    requireThat(slack >= margin, direction + ' read at ' + r + ' can see [' +
      earliest + ',' + latest + '] outside guarded drive [' + a + ',' + b + ')');
    return slack;
  }
  const upGap = parent.down[0] - child.up[1] - skew;
  const wrapGap = child.period + child.up[0] - parent.down[1] - skew;
  requireThat(Math.min(upGap, wrapGap) >= 1 + margin, 'direction change lacks a released tick');
  return {upSlack:window(child.up, parent.reads[side], 'up'),
    downSlack:window(parent.down, child.reads.at(-1), 'down'), upGap, wrapGap};
}

function budget(input = {}) {
  const b = {minDelay:3, maxDelay:5, skew:1, margin:0, ...input};
  requireThat(Object.keys(b).length === 4 && Object.values(b).every(n => uint(n,64)) &&
    b.minDelay >= 3 && b.maxDelay >= b.minDelay, 'invalid link budget');
  return b;
}

// Each parent instantiates two distinct copies of the preceding level.
// They share the same role proof, never state, wires or leaf inputs.
// The flat mode deliberately repeats the identical local/link obligations.
function verify(cache, {depth,op,images}, assumptions = {}, rows = 64, {flat=false,deadline} = {}) {
  requireThat(uint(depth,32) && depth >= 1 && Array.isArray(images) && images.length === depth+1,
    'expected one image per height, depth 1..32');
  const custom = typeof op === 'string' && op.startsWith('lut-') ? op.slice(4) : '';
  requireThat(truth.has(op) || (op === 'ready' && depth >= 3) ||
    (custom.length === depth && !/[^a-f0-9]/.test(custom)), 'unknown requested operation or depth');
  requireThat(uint(rows,64) && rows > 0, 'invalid burst length');
  const model = budget(assumptions);
  const levels = [];
  let localCases = 0, rolesChecked = 0, linksChecked = 0, reusedCases = 0;
  let sampleSlack = Infinity, releasedTicks = Infinity;
  if (flat) requireThat(depth <= 16, 'flat baseline capped at depth 16');
  for (let h = 0; h <= depth; h++) {
    const role = h === 0 ? 'leaf' : h === depth ? 'root' : 'relay';
    const gate = !h ? null : custom ? '0x'+custom[h-1] :
      op === 'ready' ? (h < 3 ? 'or' : 'and') : op;
    const table = !h ? 0 : custom ? Number(gate) : truth.get(gate);
    const copies = 2 ** (depth-h);
    let level;
    try {
      for (let n = 0; n < (flat ? copies : 1); n++) {
        const words = images[h];
        validate(words,role);
        // At most one entry per height, keyed by the full word sequence.
        // Link assumptions, row counts and deadlines are always checked anew.
        const key = cache && !flat ? [role,table,...words].join(',') : null;
        let summary;
        if (key && cache[h]?.key === key) {
          summary = cache[h].summary;
          reusedCases += summary.cases;
        } else {
          summary = summarize(words,role,table);
          if (key) {
            for (const field of ['up','down','reads']) if (summary[field]) Object.freeze(summary[field]);
            cache[h] = {key,summary};
          }
        }
        rolesChecked++;
        localCases += summary.cases;
        const links = [];
        if (h) for (const side of [0,1]) {
          const edge = link(levels[h-1],summary,side,model);
          sampleSlack = Math.min(sampleSlack,edge.upSlack,edge.downSlack);
          releasedTicks = Math.min(releasedTicks,edge.upGap,edge.wrapGap);
          links.push(edge);
          linksChecked++;
        }
        level = {height:h,role,gate,copies,words:images[h].length,...summary,links};
      }
    } catch (e) { throw Error('height ' + h + ' — ' + e.message); }
    levels.push(level);
  }
  const period = levels[0].period;
  // The most distant pair of clocks is separated by at most 2*depth edges.
  const clusterTicksUpperBound = period * rows + 2 * depth * model.skew;
  if (deadline !== undefined) requireThat(Number.isSafeInteger(deadline) &&
    clusterTicksUpperBound <= deadline, 'cluster deadline cannot be certified');
  return {depth,op,rows,model,leaves:2**depth,nodes:2**(depth+1)-1,
    period,executionTicks:period*rows,clusterTicksUpperBound,rolesChecked,linksChecked,localCases,
    evaluatedCases:localCases-reusedCases,reusedCases,sampleSlack,releasedTicks,levels};
}

function prove(...args) { return verify(null,...args); }
function session() {
  const cache=[];
  return (...args) => verify(cache,...args);
}
// Both tree protocols use the same restricted decoder and physical link rules.
module.exports = {prove,session,validate,trace,link,budget};
