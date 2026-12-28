'use strict';

// One program counter remembers 1..3 bits of the reflected USB remainder.
// P0 drives the least significant bit. P1 receives the next slice's P0.
// P2 is the command pulse. P3 is tied low for unconditional branches.
// A bit is consumed even during CRC transmission, with zero feedback.
const stop=['stop:','step 1 0 0','halt'];
const jump=state=>'branch 3 0 s'+state;
const wait='wait 2 1 4096';
const terminate='branch 2 1 stop';
const step=(n,s)=>'step '+n+' '+(s&1)+' 1';

// The top three bits of both 0x14 and 0xa001 are 101. With no carry
// entering from above, s' = (s >> 1) XOR (feedback ? 5 : 0).
function top(){
  const code=[];
  const one=s=>(s>>1)^5;
  function feedback(s,fallThrough){
    code.push('f'+s+':',step(10,s),terminate);
    if(!fallThrough)code.push(jump(one(s)));
  }
  // Place 6 -> 3 and 5 -> 2 -> 1 -> 0 adjacently for feedback zero.
  // Only paths where Q changes fall through, so even unchanged-Q paths
  // rearm no sooner than +15. Three other entries follow a feedback-one
  // path. Saving these seven jumps fits all states in one 64-word store.
  const order=[7,6,3,5,2,1,0,4];
  for(const [i,s] of order.entries()){
    if(s>=4&&s!==7)feedback((s^5)<<1,true);
    code.push('s'+s+':',step(1,s),wait,step(11,s),'branch 2 1 f'+s);
    // Low at +12 cannot mean STOP. If Q stays unchanged we can rearm
    // early because the pulse is already over. Otherwise hold to +24.
    if((s^(s>>1))&1)code.push(step(11,s));
    if(order[i+1]!==s>>1)code.push(jump(s>>1));
  }
  for(let s=0;s<8;s++)if((s&1)||one(s)===7)feedback(s,false);
  return code.concat(stop).join('\n')+'\n';
}

function lower(size,tap){
  const code=[],high=1<<(size-1);
  // At +24 P1 still presents the old synchronized value. The earliest
  // change of any higher slice's raw output is that very edge.
  function shift(s,feedback){
    const next=(s>>1)^feedback;
    code.push(step(tap?10:22,s),terminate,'branch 1 1 s'+(next^high),jump(next));
  }
  for(let s=2*high-1;s>=0;s--){
    code.push('s'+s+':',step(1,s),wait);
    if(tap)code.push(step(11,s),'branch 2 1 f'+s);
    shift(s,0);
    if(tap){
      // Bit zero of CRC16 gets bit one XOR feedback.
      code.push('f'+s+':');
      shift(s,1);
    }
  }
  return code.concat(stop).join('\n')+'\n';
}

function plan(width){
  if(width!==5&&width!==16)throw Error('expected CRC width 5 or 16');
  const sizes=width===5?[2,3]:[1,3,3,3,3,3];
  let offset=0;
  return sizes.map((size,i)=>{
    const last=i===sizes.length-1;
    const item={name:'slice'+offset,offset,size,
      source:last?top():lower(size,width===16&&i===0)};
    offset+=size;
    return item;
  });
}

module.exports={plan};
