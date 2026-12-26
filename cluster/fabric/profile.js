'use strict';
// One definition of the images, timing comparators and read enables. Reopen
// the actual binary files. Never trust a saved report or a nominal slot size.
const fs = require('node:fs');
const path = require('node:path');
const {load,build} = require('../run');
const {prove} = require('../proof');
const {hex} = require('../../lib/isa');

function profile(dir, depth, op, model, rows) {
  // This build expands actual RTL instances. The separate symbolic checker
  // supports much larger descriptions without constructing every instance.
  if (depth > 30) throw Error('materialized island indexes must fit signed 32 bits');
  const tree = load(dir, depth, op);
  const report = prove(tree, model, rows);
  const longest = 4 * Math.max(...tree.images.map(w => w.length));
  const lines = [
    'localparam integer PERIOD = '+report.period+', BYTES = '+longest+';',
    'function automatic [8:0] image_size(input integer h);',
    '  case (h)',
    ...tree.images.map((ws,h) => '    '+h+': image_size = '+4*ws.length+';'),
    '    default: image_size = 0;',
    '  endcase',
    'endfunction',
    'function automatic [31:0] image_word(input integer h, input [5:0] pc);',
    '  begin',
    '    image_word = 0;',
    '    case (h)'
  ];
  tree.images.forEach((words,h) => {
    lines.push('      '+h+': case (pc)');
    words.forEach((word,i) => lines.push('        '+i+": image_word = 32'h"+hex(word)+';'));
    lines.push('        default: image_word = 0;', '      endcase');
  });
  lines.push('      default: image_word = 0;', '    endcase', '  end', 'endfunction');
  for (const name of ['expected_oe','read_mask']) {
    lines.push('function automatic [3:0] '+name+'(input integer h, input [15:0] t);',
      '  begin', '    '+name+' = 0;', '    case (h)');
    for (const {height:h,up,down,reads} of report.levels) {
      lines.push('      '+h+': begin');
      if (name === 'expected_oe') {
        for (const [range,mask] of [[up,1],[down,6]]) if (range)
          lines.push('        if (t >= '+range[0]+' && t < '+range[1]+') expected_oe = '+mask+';');
      } else {
        const pins = h === 0 ? [0] : [1,2,0];
        reads.forEach((tick,i) => lines.push('        if (t == '+tick+') read_mask = '+(1<<pins[i])+';'));
      }
      lines.push('      end');
    }
    lines.push('      default: '+name+' = 0;', '    endcase', '  end', 'endfunction');
  }
  fs.writeFileSync(path.join(dir,'schedule.vh'), lines.join('\n')+'\n');
  fs.writeFileSync(path.join(dir,'dimensions.vh'), [
    '`ifndef EV_DIMENSIONS','`define EV_DIMENSIONS','`define EV_DEPTH '+depth,
    '`define EV_ROWS '+report.rows, '`define EV_EXTRA_MIN '+(report.model.minDelay-3),
    '`define EV_EXTRA_MAX '+(report.model.maxDelay-3), '`endif',''
  ].join('\n'));
  return report;
}

function generate(dir, depth=2, op='or', model={}, rows=8) {
  build(dir,depth,op,model,rows);
  return profile(dir,depth,op,model,rows);
}

if (require.main === module) {
  const dir = path.join(__dirname,'../../out/fabric/example');
  const proof = generate(dir);
  console.log('Generated',dir,'with',proof.nodes,'nodes per island and',proof.period,'clocks per row');
}
module.exports = {profile,generate};
