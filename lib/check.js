'use strict';
// Translation validation. No call to the optimizer or the interpreter.
// Each block starts with arbitrary output latches, arbitrary TX and arbitrary
// RX. Represent TX by a deque of labels, and compare maximal constant runs.
// A wait is a barrier, checked exactly, including its inclusive timeout.
// RX is observationally identical if the ordered sample pins AND times match.
const {split}=require('./isa');
function canonical(block) {
  const bits=['b0','b1','b2','b3','b4','b5','b6','b7'];
  const runs=[];
  let offset=0, region=0;
  function emit(w) {
    if(w>>>30===1){
      runs.push({wait:(w>>>28)&3,level:(w>>>27)&1,limit:(w&0xffff)+1,tx:bits.join(',')});
      region++;
      offset=0;
      return;
    }
    const v=w>>>26&15, e=w>>>22&15, m=w>>>20&3, t=(w&511)+1;
    const pin0=[String(v&1),bits[0],bits[7],'0'][m];
    const en0=m===3?'!'+bits[7]:String(e&1);
    const bus=[v>>1,pin0,e>>1,en0].join('/');
    const prev=runs.at(-1);
    const s=w>>>16&7;
    if(!s&&prev&&prev.bus===bus)prev.ticks+=t;
    else runs.push({region,offset,bus,sample:s?s-1:null,ticks:t});
    offset+=t;
    if(w&(1<<19)){
      if(m===2||m===3)bits.unshift(bits.pop());
      else bits.push(bits.shift());
    }
  }
  for(let i=0;i<block.seq.length;i++){
    const w=block.seq[i];
    emit(w);
    if(w>>>30===0){
      const count=(w>>9)&15, first=i-((w>>13)&7);
      for(let t=0;t<count;t++)for(let k=first;k<=i;k++)emit(block.seq[k]);
    }
  }
  const terminator=block.term===null?'next':block.target===null?'halt':
    ['branch',block.term>>>28&3,block.term>>>27&1,block.target].join(' ');
  runs.push({tx:bits.join(','),terminator});
  return runs;
}
function check(before,after){
  const left=split(before), right=split(after);
  if(left.length!==right.length)throw Error('different control-flow partition');
  let records=0;
  for(let i=0;i<left.length;i++){
    const x=canonical(left[i]),y=canonical(right[i]);
    for(let j=0;j<Math.max(x.length,y.length);j++){
      const a=x[j],b=y[j];
      if(!a||!b||a.ticks!==b.ticks||a.sample!==b.sample||a.bus!==b.bus||
         a.region!==b.region||a.offset!==b.offset||a.wait!==b.wait||a.level!==b.level||
         a.limit!==b.limit||a.tx!==b.tx||a.terminator!==b.terminator){
        throw Error('equivalence failed in block '+i+', record '+j+'\n  expected '+
          JSON.stringify(a)+'\n  observed '+JSON.stringify(b));
      }
      records++;
    }
  }
  return {blocks:left.length,records};
}
module.exports={check};
