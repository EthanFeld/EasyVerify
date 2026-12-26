'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {compile} = require('../program');
const {hex} = require('../../lib/isa');
const root = path.resolve(__dirname, '../..');
const env = {...process.env};
if (process.platform === 'win32') {
  const key = Object.keys(env).find(k => k.toLowerCase() === 'path');
  const bin = env[key].split(';').find(d => fs.existsSync(path.join(d, 'yosys.exe')));
  if (bin) env[key] = [bin, path.resolve(bin, '../lib'), env[key]].join(';');
}

function prove(test) {
  const repair = test === 'xor6';
  const op = repair ? 'xor' : test;
  if (!['xor','and','or'].includes(op)) throw Error('expected xor, and, or or xor6');
  const {images:[leaf, parent]} = compile(1, op, repair ? {maxDelay:6} : undefined);
  const cwd = path.join(root, 'out/cluster-formal', test);
  fs.mkdirSync(cwd, {recursive:true});
  fs.copyFileSync(path.join(__dirname, 'collective.sv'), path.join(cwd, 'collective.sv'));
  const start = 1;
  const symbol = {and:'&', or:'|', xor:'^'}[op];
  const write = (name, content) => fs.writeFileSync(path.join(cwd, name), content+'\n');
  // Specialize only the initial program memory in a local copy. Unused
  // addresses are unreachable by the checked PC invariant. No loader here.
  const core = fs.readFileSync(path.join(root, 'src/ev_core.v'), 'utf8');
  const marker = 'reg [31:0] mem [0:63];';
  if (!core.includes(marker) || !core.includes('module ev_core ('))
    throw Error('Unexpected core declaration');
  const init = Array.from({length:64}, (_,i) =>
    `mem[${i}] = ROOT_IMAGE ? 32'h${hex(parent[i] ?? 0)} : 32'h${hex(leaf[i] ?? 0)};`);
  write('ev_core.v', core.replace('module ev_core (','module ev_core #(parameter ROOT_IMAGE=0) (')
    .replace(marker, marker + '\ninitial begin\n'+init.join('\n')+'\nend'));
  write('images.vh', `localparam ROOT_WORDS=${parent.length}, LEAF_WORDS=${leaf.length};`);
  write('config.vh', `localparam [7:0] START = ${start};\nassign expected = x[0] ${symbol} y[0];`);
  // Independent specifications for the original and retimed images.
  const [slot, width, row, max] = repair ? [9,7,19,6] : [8,6,17,5];
  write('timing.vh', `localparam SLOT=${slot}, WIDTH=${width}, ROW=${row}, MAX_DELAY=${max};`);
  // SAT step 1 is the initial state. The last step observes the latest
  // launch (START+2), ROW execution edges and the updated HALT state.
  const steps = start + row + 4;
  const sat = `sat -seq ${steps} -prove-skip ${steps-1} -show x,y,launch_a,launch_b,expected,a_result,b_result`;
  write('prove.ys', [
    'read_verilog -sv ev_core.v collective.sv',
    'prep -top collective -flatten',
    'memory_map',
    'opt -full',
    'check -assert',
    sat + ' -set late 0 -verify -prove ok 1',
    'log PASS bounded collective',
    sat + ' -set late 1 -falsify -prove mismatch 0 -dump_vcd late.vcd',
    'log PASS delay counterexample'
  ].join('\n'));
  const t = Date.now();
  execFileSync('yosys', ['-Q','-q','-l','proof.log','-s','prove.ys'],
    {cwd, env, timeout:60000, windowsHide:true});
  console.log(`PASS ${op} three cores, ${steps} SAT steps, 3..${max} clocks and ${max+1}-clock witness (${Date.now()-t} ms)`);
}
for (const op of process.argv.length===2 ? ['xor','and','or','xor6'] : process.argv.slice(2)) prove(op);
