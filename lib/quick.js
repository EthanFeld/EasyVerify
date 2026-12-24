'use strict';
// Numeric encoding of the same records as check.js. No hashing, truncation,
// clock-by-clock expansion or enumeration of possible pin values.
const {split}=require('./isa');

function encode(block){
  const out=[];
  let q=0,lastBus=-1;
  const {seq,term,target}=block;
  let again=0;
  for(let pc=0;pc<seq.length;){
    const w=seq[pc];
    if(w>>>30===1){
      // A WAIT has a negative record and preserves the full word and TX state.
      out.push(-(w*8+q));
      lastBus=-1;
      pc++;
      continue;
    }
    const mode=w>>>20&3;
    let value=w>>>26&15,enable=w>>>22&15,symbol=0;
    if(mode){
      value&=14;
      const bit=mode===1?q:(q+7)&7;
      // 0 is literal, 1..8 are TX-driven values, 9..16 inverted TX enables.
      symbol=1+bit;
      if(mode===3){enable&=14;symbol+=8;}
    }
    const bus=value|(enable<<4)|(symbol<<8);
    const sample=w>>>16&7;
    const span=((w&511)+1)*65536;
    if(!sample&&bus===lastBus)out[out.length-1]+=span;
    else out.push(span+bus+(sample<<13));
    lastBus=bus;
    if(w&0x80000)q=(q+(mode>=2?7:1))&7;
    const extra=w>>>9&15;
    if(extra){
      if(!again)again=extra+1;
      if(--again){pc-=w>>>13&7;continue;}
    }
    pc++;
  }
  // Position in the block list survives relocation. Terminator is always
  // a separate final record. A block without an explicit terminator falls through.
  const edge=term===null?0:target===null?1:2+((term>>>27&7)*512)+target;
  out.push(edge*8+q);
  return out;
}

function prepare(reference){
  const spec=split(reference).map(encode);
  const records=spec.reduce((n,b)=>n+b.length,0);
  return function verify(candidate){
    const blocks=split(candidate);
    if(blocks.length!==spec.length)throw Error('different control-flow partition');
    for(let i=0;i<blocks.length;i++){
      const got=encode(blocks[i]),want=spec[i];
      const n=Math.max(got.length,want.length);
      for(let j=0;j<n;j++)if(got[j]!==want[j])throw Error('equivalence failed in block '+i+', record '+j);
    }
    return {blocks:blocks.length,records};
  };
}
function quickCheck(before,after){return prepare(before)(after);}
module.exports={prepare,quickCheck};
