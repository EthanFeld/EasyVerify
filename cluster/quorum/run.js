'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {performance}=require('node:perf_hooks');
const {prove}=require('./proof');
const {trial}=require('./trial');

function load(dir,depth) {
  if (!Number.isInteger(depth) || depth<1 || depth>40) throw Error('depth must be 1..40');
  const images=Array.from({length:depth+2},(_,h)=>{
    const bytes=fs.readFileSync(path.join(dir,'h'+h+'.bin'));
    if (!bytes.length || bytes.length>256 || bytes.length%4) throw Error('invalid binary at height '+h);
    return Array.from({length:bytes.length/4},(_,i)=>bytes.readUInt32LE(4*i));
  });
  return {depth,images};
}
function build(dir,depth) {
  const {compile}=require('./program'), {emit}=require('../../ev');
  const tree=compile(depth);
  fs.mkdirSync(dir,{recursive:true});
  tree.images.forEach((words,h)=>{
    const stem=path.join(dir,'h'+h);
    fs.writeFileSync(stem+'.ev',tree.sources[h]);
    emit(stem,words);
  });
}
function main([command='build',d='40',...extra]) {
  const depth=Number(d);
  if (!['build','check'].includes(command) || extra.length ||
      !Number.isInteger(depth) || depth<1 || depth>40)
    throw Error('node cluster/quorum/run.js [build|check] [1..40]');
  const dir=path.join(__dirname,'../../out/quorum',String(depth));
  if (command==='build') build(dir,depth);
  const input=load(dir,depth), start=performance.now();
  const proof=prove(input), t=performance.now();
  const scenario=trial(proof), end=performance.now();
  const {levels,...summary}=proof;
  if (command==='build') {
    fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify({proof,scenario},null,2)+'\n');
  }
  console.log('PASS conditional proof from',input.images.length,'binary images in',dir);
  console.log(summary);
  console.log('PASS compressed replay of 32 single-vote vetoes across',
    scenario.distinctTargets,'distinct shards. First pair:');
  console.log(scenario.pairs[0]);
  console.log('Proof',(t-start).toFixed(3),'ms, compressed replay',(end-t).toFixed(3),'ms');
}
if (require.main===module) main(process.argv.slice(2));
module.exports={build,load};
