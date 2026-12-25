'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const inputs=['../lib/check.js','../lib/optimizer.js','../lib/isa.js','../lib/sim.js',
  '../rtl/ev_core.v','../test/cosim.js','../test/tb_compare.v','search-run.js','search-tasks.js','common.js','SEARCH-PROMPT.txt','private/holdout.js','../lib/reschedule.js'];
const file=path.join(__dirname,'search-freeze.json');
const sha256=Object.fromEntries(inputs.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(require('./input-path')(name))).digest('hex')]));
const schedule=require('./search-tasks').schedule;
if(process.argv.includes('--create')){
  const info={utcMs:Date.now(),runtime:process.version,platform:process.platform,arch:process.arch,schedule,sha256};
  fs.writeFileSync(file,JSON.stringify(info,null,2)+'\n',{flag:'wx'});
}
const before=JSON.parse(fs.readFileSync(file));
assert.deepEqual(before.sha256,sha256);
assert.deepEqual(before.schedule,schedule);
console.log('Matched '+inputs.length+' frozen inputs and assignment order.');
