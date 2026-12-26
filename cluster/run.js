'use strict';
// The verifier consumes machine words, not a success flag or compiler log.
const fs = require('node:fs');
const path = require('node:path');
const {prove} = require('./proof');

function load(dir, depth, op) {
  if (!Number.isInteger(depth) || depth<1 || depth>32) throw Error('depth must be 1..32');
  const images = Array.from({length:depth+1}, (_,h) => {
    const bytes = fs.readFileSync(path.join(dir,'h'+h+'.bin'));
    if (!bytes.length || bytes.length>256 || bytes.length%4) throw Error('bad binary at height ' + h);
    return Array.from({length:bytes.length/4}, (_,i) => bytes.readUInt32LE(4*i));
  });
  return {depth,op,images};
}

function build(dir, depth, op, model, rows) {
  const tree = require('./program').compile(depth,op,model);
  prove(tree,model,rows);
  fs.mkdirSync(dir,{recursive:true});
  const {emit}=require('../ev');
  tree.images.forEach((words,h) => {
    const stem=path.join(dir,'h'+h);
    fs.writeFileSync(stem+'.ev',tree.sources[h]);
    emit(stem,words);
  });
  const report=prove(load(dir,depth,op),model,rows);
  fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}

function main([command='build', op='ready', d='20', policy='default', r='64', ...extra]) {
  const depth=Number(d), rows=Number(r);
  const models = new Map([['default',{}],['guarded',{margin:1}],['long',{maxDelay:6}]]);
  if (!['build','check'].includes(command) || !models.has(policy) || extra.length ||
      !(['xor','and','or','ready'].includes(op) || /^lut-[0-9a-f]{1,32}$/.test(op)) || !Number.isInteger(depth) ||
      depth<1 || depth>32 || !Number.isInteger(rows) || rows<1 || rows>64)
    throw Error('node cluster/run.js build|check ready|xor|and|or|lut-HEX DEPTH default|guarded|long ROWS');
  const dir=path.join(__dirname,'../out/cluster',[op,depth,policy,rows].join('-'));
  const model=models.get(policy);
  const report=command==='build' ? build(dir,depth,op,model,rows)
    : prove(load(dir,depth,op),model,rows);
  const {levels,...summary}=report;
  console.log('PASS conditional tree proof from binary images',dir);
  console.log(summary);
}
if (require.main===module) {
  try { main(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exitCode=1; }
}
module.exports = {load,build};
