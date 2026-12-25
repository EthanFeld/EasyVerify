'use strict';

// Each path *ends* with a decision for the next bit. The default path
// stays in the same group, a taken branch switches to the other group.
// Both consume one instruction and neither needs a pin tied to a constant.
function bridge({invert = 0, combine = 'none'} = {}) {
  if (!Number.isInteger(invert) || invert < 0 || invert > 255)
    throw Error('invert must be a byte');
  if (!['none', 'and', 'or'].includes(combine)) throw Error('Unknown operation');
  const lines = [
    '; Local P0 TX, P1 RX. 60 MHz, 1 Mbaud 8N1, LSB first.',
    'step 1 1 1',         // idle
    'wait 1 1 60',
    'wait 1 0 65536',     // incoming start edge
    'step 29 1 1',
    'wait 1 0 1',         // reject a short start
    'step 59 0 1',        // outgoing start
    'branch 1 1 high0'    // inspect data bit 0
  ];
  for (const level of [0, 1]) {
    for (let i=0; i<8; i++) {
      const transformed = level ^ ((invert >>> i) & 1);
      // z AND m = m when z=1, else 0. z OR m = m when z=0, else 1.
      const useMask = combine === 'and' && transformed === 1 ||
                      combine === 'or' && transformed === 0;
      const mode = useMask ? '0 1 lsb' : transformed + ' 1 lit';
      lines.push((level ? 'high' : 'low') + i + ':');
      lines.push('step 59 ' + mode + ' 1 p1'); // capture input and rotate mask right
      if (i < 7) lines.push('branch 1 ' + (level ? '0 low' : '1 high') + (i+1));
    }
    lines.push('wait 1 1 1', 'step 1 1 1', 'halt');
  }
  return lines.join('\n') + '\n';
}

module.exports = {bridge};

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  const {compact, emit} = require('../../ev');
  const dir = process.argv[2];
  if (!dir) throw Error('Usage: node protocols/bridge/index.js output-directory');
  fs.mkdirSync(dir, {recursive:true});
  for (const [name, opts] of Object.entries({
    echo:{}, xor20:{invert:0x20}, and:{combine:'and'}, or:{combine:'or'}
  })) {
    const stem = path.join(dir, name);
    const source = bridge(opts);
    emit(stem, compact(source).words);
    fs.writeFileSync(stem+'.ev', source);
  }
}
