'use strict';
// Direct clock-by-clock interpreter. It decodes the packed image in place.
// The host supplies already synchronized pin samples. The trace includes halt.
function simulate(words,tx=0,read=()=>0,limit=1000000){
  if(!Number.isInteger(tx)||tx<0||tx>255)throw Error('invalid TX byte');
  if(!Number.isSafeInteger(limit)||limit<=0||limit>10000000)throw Error('bad simulation limit');
  let cap=Math.min(limit,words.some(w=>w>>>30===0&&(w&511)>=64)?8192:512);
  let value=new Uint8Array(cap),oe=new Uint8Array(cap),pins=new Uint8Array(cap),rx=new Uint8Array(cap);
  let pc=0,remain=0,repeat=0,cycles=0,v=0,e=0,b=0,done=false,fault=false,issued=0;
  function grow(a){const next=new Uint8Array(cap);next.set(a);return next;}
  while(!done){
    if(cycles===limit)throw Error('cycle bound reached at pc '+pc);
    if(cycles===cap){
      cap=Math.min(limit,cap*2);value=grow(value);oe=grow(oe);rx=grow(rx);pins=grow(pins);
    }
    const w=words[pc], input=read(cycles);
    if(w===undefined)throw Error('PC outside program: '+pc);
    if(!Number.isInteger(input)||input<0||input>15)throw Error('bad pin sample at cycle '+cycles);
    if(!remain)issued++;
    const match=(((input>>>(w>>>28&3))&1)===(w>>>27&1));
    switch(w>>>30){
      case 0:{
        if(!remain){
          remain=1+(w&511);
          v=w>>>26&15;e=w>>>22&15;
          const mode=w>>>20&3, s=w>>>16&7;
          if(mode===1)v=(v&14)|(tx&1);
          if(mode===2)v=(v&14)|(tx>>>7);
          if(mode===3){v&=14;e=(e&14)|(1^(tx>>>7));}
          if(s&&s<=4)b=(b*2+(input>>(s-1)&1))&255;
          if(w&0x80000)tx=mode>=2?((tx<<1)&255)|(tx>>>7):(tx>>>1)|((tx&1)<<7);
        }
        if(!--remain){
          const trips=w>>>9&15;
          if(trips){
            if(!repeat)repeat=trips+1;
            if(--repeat){pc-=w>>>13&7;break;}
          }
          pc++;
        }
        break;
      }
      case 1:
        if(!remain)remain=(w&65535)+1;
        if(match){pc++;remain=0;}
        else if(!--remain){done=fault=true;v=e=0;}
        break;
      case 2: pc=match?w&63:pc+1;break;
      case 3: done=true;break;
    }
    value[cycles]=v;oe[cycles]=e;rx[cycles]=b;pins[cycles]=input;cycles++;
  }
  return {value:value.subarray(0,cycles),oe:oe.subarray(0,cycles),pins:pins.subarray(0,cycles),
    rx:rx.subarray(0,cycles),fault,cycles,issued,txFinal:tx};
}
module.exports={simulate};
