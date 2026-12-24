'use strict';
// Host microbenchmark. No network, external packages, or simulator processes.
// Reports medians in microseconds per equivalence check of one source/image
// pair. The concrete baseline covers TX=0..255 and one pin stream per TX.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {build,emit}=require('../ev'),{check}=require('../lib/check');
const {simulate}=require('../lib/sim'), {tune}=require('../lib/tune');
const {performance}=require('node:perf_hooks');
const config=require('../examples/spi-window.json');
const root=path.join(__dirname,'..'), examples=path.join(root,'examples');
const out=process.argv[2];
const same=(a,b)=>Buffer.compare(a,b)===0;
const pins=t=>(t*5|6)&15;
function sweep(b) {
  for(let tx=0;tx<256;tx++){
    const x=simulate(b.input,tx,pins), y=simulate(b.words,tx,pins);
    assert(x.cycles===y.cycles&&x.fault===y.fault&&x.txFinal===y.txFinal&&
      same(x.value,y.value)&&same(x.oe,y.oe)&&same(x.rx,y.rx));
  }
}
function timing(fn,batch=1){
  fn();
  const samples=[];
  for(let i=0;i<9;i++){
    const t=performance.now();
    for(let j=0;j<batch;j++)fn();
    samples.push((performance.now()-t)*1000/batch);
  }
  samples.sort((a,b)=>a-b);
  return +samples[4].toFixed(2);
}
const report={runtime:process.version,platform:process.platform,unit:'microseconds',rounds:9,programs:{}};
for(const f of fs.readdirSync(examples).filter(f=>f.endsWith('.ev')).sort()){
  const name=f.slice(0,-3), src=fs.readFileSync(path.join(examples,f),'utf8'), b=build(src);
  if(out)emit(path.join(out,'images',name),b.words);
  const record={expanded:b.input.length,peephole:b.baseline.length,search:b.words.length,
    candidates:b.stats.candidates,blocks:b.proof.blocks,records:b.proof.records,
    checkUs:timing(()=>check(b.input,b.words),500),sweepUs:timing(()=>sweep(b)),
    buildUs:timing(()=>build(src),10)};
  report.programs[name]=record;
}
const result=tune(config);
report.tuner={...result,searchUs:timing(()=>tune(config))};
if(out){
  for(const y of result.frontier)emit(path.join(out,'images','spi-'+y.size+'w'),y.words);
  fs.writeFileSync(path.join(out,'benchmark.json'),JSON.stringify(report,null,2)+'\n');
}
console.log(JSON.stringify(report,null,2));
