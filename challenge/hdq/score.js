'use strict';
// This scorer is included in the pre-author commitment. The later RTL
// replay and formal proof are separate checks. Neither changes this score.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const hash=v=>require('node:crypto').createHash('sha256').update(v).digest('hex');
const read=f=>fs.readFileSync(path.resolve(__dirname,f));
function verify(){
  const manifest=JSON.parse(read('commitment.json'));
  for(const [file,expected] of Object.entries(manifest.sha256))
    assert.equal(hash(read(file)),expected,'pre-author commitment mismatch for '+file);
  return manifest;
}
function evaluate(source){
  const manifest=verify();
  const {vectors,expectation}=require('./judge');
  assert.equal(vectors.length,manifest.cases);
  const {compact}=require('../../ev'),{simulate}=require('../../lib/sim');
  const score={source:hash(source),cases:vectors.length,passed:0,reads:0,timeouts:0,failures:[]};
  let words;
  try{
    const image=compact(source);
    words=image.words;
    const bytes=Buffer.alloc(4*words.length);
    words.forEach((w,i)=>bytes.writeUInt32LE(w,i*4));
    Object.assign(score,{expanded:image.input.length,words:words.length,binary:hash(bytes)});
  }catch(e){score.failures.push({compile:e.message});return score;}
  for(const [index,v] of vectors.entries()){
    const {tx,rx,end,fault,host,peer}=expectation(v);
    // Failure on the first drive discrepancy makes it sound to use the
    // specified feedback for P0 until then. The peer owns all reply pulses.
    const pins=t=>(t<3?1:Number(!host(t-3)&&!peer(t-3)))|((t*13+index*7)&14);
    try{
      const trace=simulate(words,tx,pins,end+2);
      for(let t=0;t<trace.cycles;t++){
        if(trace.oe[t]!==host(t)||trace.value[t]!==0)throw Error('drive at '+t);
      }
      if(trace.cycles!==end+1)throw Error('finished at '+(trace.cycles-1)+' expected '+end);
      if(+trace.fault!==+fault)throw Error('wrong fault status');
      if(trace.rx[end]!==rx)throw Error('RX '+trace.rx[end]+' expected '+rx);
      score.passed++;
      if(fault)score.timeouts++;else score.reads++;
    }catch(e){score.failures.push({index,name:v.name,error:e.message});}
  }
  return score;
}
if(require.main===module){
  const first=path.join(__dirname,'first.json');
  const result=evaluate(read('read.ev').toString('utf8'));
  if(process.argv.includes('--record'))fs.writeFileSync(first,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  else assert.deepEqual(result,JSON.parse(read('first.json')));
  console.log(result);
  if(result.passed!==result.cases)process.exitCode=1;
}
module.exports={read,hash,verify,evaluate};
