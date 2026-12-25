'use strict';
// Adapter for the flat OpenROAD final/nl + final/sdf pair, IHP CMOS5L and
// Icarus. Fail on lost arcs or cells instead of accepting partial annotation.
const assert = require('node:assert/strict');
const top = 'tt_um_easyverify';
function prepare(netlist, sdf, models) {
  const scale = sdf.match(/\(TIMESCALE\s+(\d+)\s*(ns|ps)\s*\)/i);
  assert(scale, 'expected SDF timescale in ns or ps');
  const ps = Number(scale[1]) * (scale[2].toLowerCase() === 'ns' ? 1000 : 1);
  assert(sdf.includes('"' + top + '"'), 'wrong design');
  const clean = s => s.replaceAll('\\', '');
  let clipped = 0, zero = 0, merged = 0, paths = 0, connected = 0, empty = 0;
  const divider = sdf.match(/\(DIVIDER\s+([./])\)/)?.[1] ?? '/';
  function delay(s) {
    // Some arcs, such as a reset, have no opposite-polarity transition.
    if (!s.trim()) { empty++; return 0; }
    const values = s.split(':').map(t => t.trim()).filter(Boolean).map(Number);
    assert(values.length && values.every(Number.isFinite), 'bad SDF delay ' + s);
    const n = Math.round(Math.max(...values) * ps);
    if (n < 0) clipped++;
    return Math.max(0, n);
  }
  function combine(map, key, up, down) {
    const [r,f] = map.get(key) || [0,0];
    if (map.has(key)) merged++;
    map.set(key, [Math.max(r, delay(up)), Math.max(f, delay(down ?? up))]);
  }
  const wires = new Map();
  for (const m of sdf.matchAll(/\(INTERCONNECT\s+\S+\s+(\S+)\s+\(([^()]*)\)\s*(?:\(([^()]*)\))?\s*\)/g)) {
    combine(wires, clean(m[1]), m[2], m[3]);
    connected++;
  }
  assert.equal(connected, (sdf.match(/\(INTERCONNECT\s/g)||[]).length, 'unsupported wire record');
  const instances = new Map(), arcs = new Map();
  const chunks = sdf.split(/\(CELL\s+/).slice(1);
  for (const cell of chunks) {
    const type = cell.match(/\(CELLTYPE\s+"([^"]+)"\)/)[1];
    if (type === top) continue;
    const name = clean(cell.match(/\(INSTANCE\s+([^\s)]+)\s*\)/)[1]);
    const table = new Map();
    for (const m of cell.matchAll(/\(IOPATH\s+(?:\((?:posedge|negedge)\s+(\w+)\)|(\w+))\s+(\w+)\s+\(([^()]*)\)\s*(?:\(([^()]*)\))?\s*\)/g)) {
      combine(table, (m[1] || m[2])+' '+m[3], m[4], m[5]);
      paths++;
    }
    if (!table.size) continue;
    assert(!instances.has(name), 'ambiguous name ' + name);
    instances.set(name, {type, table});
    if (!arcs.has(type)) arcs.set(type, new Set());
    for (const key of table.keys()) arcs.get(type).add(key);
  }
  assert.equal(paths, (sdf.match(/\(IOPATH\s/g)||[]).length, 'unsupported IOPATH');
  assert(paths > 0, 'empty SDF');
  const count = instances.size;
  const normalized = ['(DELAYFILE (SDFVERSION "3.0") (DESIGN "' + top + '") (DIVIDER /) (TIMESCALE 1ps)'];
  const nets = [];
  let serial = 0;
  const design = netlist.replace(/\b(sg13cmos5l_\w+)\s+([^\s(]+)\s*\(([^;]*)\)\s*;/g,
    (_, type, raw, ports) => {
      const name = clean(raw), instance = instances.get(name);
      const alias = 'ev_timed_' + (++serial);
      if (instance) {
        assert.equal(type, instance.type, name);
        instances.delete(name);
        normalized.push(`(CELL (CELLTYPE "${type}") (INSTANCE ${alias}) (DELAY (ABSOLUTE`);
        for (const [key,[r,f]] of instance.table) {
          normalized.push(`(IOPATH ${key} (${r}) (${f}))`);
          if (!r && !f) zero++;
        }
        normalized.push(')))');
      } else {
        assert(/_(?:antenna|tiehi|tielo|fill|decap)/.test(type), 'missing delays for '+type+' '+name);
      }
      const linked = ports.replace(/\.(\w+)\s*\(([^()]*)\)/g, (orig, pin, src) => {
        const key = name+divider+pin, delay = wires.get(key);
        if (!delay) return orig;
        wires.delete(key);
        if (!(delay[0] || delay[1])) return orig;
        const id = 'ev_route_' + nets.length;
        nets.push(`wire ${id}; assign #(${delay.join(',')}) ${id} = ${src} ;`);
        return '.'+pin+'('+id+')';
      });
      return type+' '+alias+' ('+linked+');';
    });
  assert.equal(instances.size, 0, 'unmatched SDF instance ' + instances.keys().next().value);
  // Top-level output loads have no sink cell. Report these separately.
  for (const key of wires.keys()) assert(/^(uo_out|uio_out|uio_oe)\[\d+\]$/.test(key), 'unmatched wire ' + key);
  normalized.push(')');
  const chip = '`timescale 1ps/1ps\n' + design.replace(/\bsg13cmos5l_\w+\s+ev_timed_1\b/, s => nets.join('\n')+'\n'+s);
  // Preserve the PDK logic and UDPs, replacing unsupported conditional
  // specify and timing checks with one unconditional arc per pin pair.
  const cells = models.replace(/`timescale[^\r\n]*/g,'`timescale 1ps/1ps')
    .replace(/\bmodule\s+(sg13cmos5l_\w+)\b[\s\S]*?\bendmodule\b/g,(body,type) => {
      body = body.replace(/\bspecify\b[\s\S]*?\bendspecify\b/g,'');
      const table = arcs.get(type);
      if (!table) return body;
      arcs.delete(type);
      const lines = [];
      // Icarus does not drive the delayed inputs of $setuphold/$recrem.
      for (const pin of new Set(Array.from(body.matchAll(/\bdelayed_(\w+)\b/g),m=>m[1]))) {
        if (!body.includes('assign delayed_'+pin)) lines.push(`assign delayed_${pin} = ${pin};`);
      }
      lines.push('specify');
      for (const key of table) lines.push('  ('+key.replace(' ', ' => ')+') = (0,0);');
      lines.push('endspecify','endmodule');
      return body.replace(/endmodule$/,lines.join('\n'));
    });
  assert.equal(arcs.size, 0, 'missing IHP model ' + arcs.keys().next().value);
  return {chip, cells, sdf:normalized.join('\n')+'\n',
    report:{timedCells:count, rawIOPaths:paths, interconnect:connected, nonzeroSinkWires:nets.length,
      omittedOutputWires:wires.size, mergedRecords:merged, clippedNegativeDelays:clipped,
      emptyTransitions:empty, zeroDelayArcs:zero}};
}
module.exports = prepare;
