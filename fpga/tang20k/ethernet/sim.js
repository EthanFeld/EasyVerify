'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {build}=require('../../../protocols/ethernet/program');
const {encode,symbols}=require('../../../protocols/ethernet/frames');
const {check,frames,expected}=require('./check');

const parent=path.resolve(__dirname,'../../../out/tang-ethernet');
const tag=process.argv[2];
if (tag && !/^[a-zA-Z0-9_-]+$/.test(tag)) throw Error('invalid build tag');
fs.mkdirSync(parent,{recursive:true});
const cwd=tag ? path.join(parent,tag) : fs.mkdtempSync(path.join(parent,'sim-'));
if (tag) fs.mkdirSync(cwd);
console.log(cwd);
const file=name=>path.join(cwd,name);
build(cwd);
for (const input of ['../../../src/ev_core.v','../../../src/tt_um_easyverify.v',
  '../../../protocols/ethernet/ev_eth_mac.sv','../../../protocols/ethernet/ev_eth_link.sv',
  '../pll.v','../clock.sdc','../board.cst','board.sv','bench.sv','verify.sv','build.tcl'])
  fs.copyFileSync(path.resolve(__dirname,input),file(path.basename(input)));
const inputs=Object.fromEntries(fs.readdirSync(cwd).filter(n=>n!=='verify.sv').sort().map(name=>[
  name,createHash('sha256').update(fs.readFileSync(file(name))).digest('hex')]));
fs.writeFileSync(file('inputs.json'),JSON.stringify(inputs,null,2)+'\n');

function run(tool,...args) {
  try { return execFileSync(tool,args,{cwd,encoding:'utf8',windowsHide:true,timeout:180000}); }
  catch(e) { if (e.stdout) console.error(e.stdout); throw e; }
}
run('iverilog','-Wall','-g2012','-s','verify','-o','verify.vvp','ev_core.v','tt_um_easyverify.v',
  'ev_eth_mac.sv','ev_eth_link.sv','bench.sv','board.sv','verify.sv');
const log=run('vvp','verify.vvp');
fs.writeFileSync(file('trace.txt'),log);
const records=kind=>log.split(/\r?\n/).filter(s=>s.startsWith(kind+' ')).map(s=>{
  const raw=s.split(' ')[1];
  assert.match(raw,/^[a-f0-9]+$/);
  return Buffer.from(raw,'hex').reverse();
});
const lines=name=>fs.readFileSync(file(name),'utf8').trim().split(/\r?\n/);
const reports=records('REPORT'), uart=records('UART');
const wire=lines('wire.txt'), received=lines('received.txt');
const tokens=[0,0x29,0xff];
assert.equal(reports.length,tokens.length);
assert.equal(uart.length,tokens.length-1);
assert.equal(wire.length,tokens.length*3);
assert.equal(received.length,tokens.length*2);
for (const [i,token] of tokens.entries()) {
  assert.deepEqual(reports[i],expected(token).subarray(0,15));
  if (i) console.log('UART',uart[i-1].toString('hex'),check(uart[i-1],token));
  const bodies=frames(token);
  assert.equal(received[2*i],bodies[0].toString('hex'));
  assert.equal(received[2*i+1],bodies[2].toString('hex'));
  for (const [j,body] of bodies.entries()) {
    const levels=symbols(encode(body));
    const width=levels.length*3+(levels.at(-1)===1?12:15);
    const samples=wire[3*i+j];
    assert.equal(samples.length,width*2);
    for (let t=0;t<width;t++) {
      const level=levels[Math.floor(t/3)]??1;
      const bit=Math.floor(t/6);
      const invert=j===1 && bit===(8+body.length)*8;
      if (Number(samples[t*2])!==level || Number(samples[t*2+1])!==Number(invert))
        throw Error('Incorrect Manchester pair or inversion in frame '+(3*i+j)+' at tick '+t);
    }
  }
}
console.log('PASS 9 line traces, 3 corrupted FCS bits, 6 received frames and 2 binary UART replies');
