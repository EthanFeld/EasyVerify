'use strict';
// One more tree level costs 32 clocks on the way up and 16 on return.
function schedule(depth=3){
  if(!Number.isInteger(depth)||depth<3||depth>16)throw Error('expected 3..16 levels');
  const price=64+32*depth,fill=price+16*depth,period=fill+32;
  return {depth,count:2**depth,price,fill,period};
}
// Split long literal holds at the ISA duration limit. Read the pad only
// on entry to the first STEP, even if the hold spans multiple words.
function hold(t,v=0,oe=0,first=''){
  if(t<1||t>1024)throw Error('invalid scheduled hold');
  return ['step '+Math.min(t,512)+' '+v+' '+oe+first,...(t>512?['step '+(t-512)+' '+v+' '+oe]:[])];
}
module.exports={schedule,hold};
