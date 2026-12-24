'use strict';
const {limitMs}=require('./common');
const sum=a=>a.reduce((p,v)=>p+v,0);
const mean=a=>sum(a)/a.length;
function median(a) {
  if(!a.length)return null;
  const s=a.slice().sort((a,b)=>a-b);
  return (s[(s.length-1)>>1]+s[s.length>>1])/2;
}
function summarize(rows) {
  const solved=rows.filter(r=>r.ms!==null);
  return {solved:solved.length,firstCorrect:rows.filter(r=>r.index===1).length,
    tries:sum(rows.map(r=>r.tries)),serviceMs:sum(rows.map(r=>r.serviceMs)),
    solvedMedianMs:median(solved.map(r=>r.ms)),cappedMeanMs:mean(rows.map(r=>r.ms??limitMs)),
    solvedTotalMs:sum(solved.map(r=>r.ms)),medianWords:median(solved.map(r=>r.words))};
}

// Each independent randomized coin covers TWO consecutive tasks. Treat that
// block as the sampling and randomization unit, not each firmware snapshot.
function stats(pairs){
  const both=pairs.filter(p=>p.control.ms!==null&&p.treatment.ms!==null);
  const differences=pairs.map(p=>(p.control.ms??limitMs)-(p.treatment.ms??limitMs));
  const blocks=[];
  for(let i=0;i<differences.length;i+=2)blocks.push((differences[i]+differences[i+1])/2);
  const observed=mean(blocks);
  let extreme=0;
  for(let k=0;k<2**blocks.length;k++){
    const effect=mean(blocks.map((v,i)=>k&(1<<i)?-v:v));
    if(Math.abs(effect)>=Math.abs(observed)-1e-9)extreme++;
  }
  // Exhaust all 6^6 ordered bootstrap resamples of six assignment blocks.
  const samples=[];
  function resample(n,total){
    if(n===0){samples.push(total/blocks.length);return;}
    for(const v of blocks)resample(n-1,total+v);
  }
  resample(blocks.length,0);
  samples.sort((a,b)=>a-b);
  const percentile=p=>samples[Math.floor((samples.length-1)*p)];
  const a=both.map(p=>p.control.ms),b=both.map(p=>p.treatment.ms);
  return {control:summarize(pairs.map(p=>p.control)),treatment:summarize(pairs.map(p=>p.treatment)),
    bothSolved:both.length,pairedMedianSavedMs:median(both.map(p=>p.control.ms-p.treatment.ms)),
    solvedPairMediansMs:[median(a),median(b)],
    pairedWordDifference:sum(both.map(p=>p.control.words-p.treatment.words)),
    treatmentFaster:both.filter(p=>p.control.ms>p.treatment.ms).length,
    cappedMeanSavedMs:observed,bootstrap95Ms:[percentile(.025),percentile(.975)],
    twoSidedRandomizationP:extreme/(2**blocks.length),assignments:2**blocks.length};
}
module.exports={stats,median,sum,mean};
