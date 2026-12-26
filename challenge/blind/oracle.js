'use strict';
// The judge knows the contract and the external waveform. It sees only the
// wrapper drives, status and read-back bytes. It imports no EasyVerify code.
const assert = require('node:assert/strict');
const passive = new Set(['psx','ssi','dht11','i2cack']);
const reverse = x => parseInt(x.toString(2).padStart(8,'0').split('').reverse().join(''),2);
const parity = x => (x.toString(2).match(/1/g)||[]).length & 1;

function stimulus(id,{x,at,half}) {
  const levels=[[-1,0]];
  const idle=state=>{levels[0][1]=state;};
  const add=(tick,state)=>{
    assert(tick>levels.at(-1)[0] && state>=0 && state<16);
    levels.push([tick,state]);
  };
  const msb=i=>(x>>>(7-i))&1, lsb=i=>(x>>>i)&1;
  let t=at, n=0;
  const delay=(lo,hi)=>lo+half[n++]%(hi-lo+1);
  switch(id) {
    case 'tm1637':
    case 'pcf8574':
      idle(3);
      add(91,2); add(100,3);
      if(id==='pcf8574'){ add(181,2); add(190,3); }
      break;
    case 'hc165':
      add(25,msb(0));
      for(let i=1;i<8;i++) add(65+(i-1)*40,msb(i));
      break;
    case 'nes':
      add(12,msb(0));
      for(let i=1;i<8;i++) add(24+(i-1)*12,msb(i));
      break;
    case 'mcp3008':
      for(let i=0;i<8;i++) add(142+i*20,8*msb(i));
      add(302,0);
      break;
    case 'ds1302':
      for(let i=0;i<8;i++) add(162+i*20,lsb(i));
      break;
    case 'dht11':
      idle(1);
      for(let i=0;i<8;i++){
        add(t,0); add(t+50,1); t+=msb(i)?120:76;
      }
      add(t,0);
      break;
    case 'psx':
      idle(3);
      for(let i=0;i<8;i++){
        add(t,lsb(i)); t+=delay(30,48);
        add(t,2|lsb(i)); t+=delay(30,48);
      }
      break;
    case 'ssi':
      idle(3); add(t,1);
      for(let i=0;i<8;i++){
        t+=delay(18,31); add(t,2|msb(i));
        t+=delay(18,31); add(t,msb(i));
      }
      break;
    case 'i2cack':
      idle(3); add(t,2); t+=30;
      for(let i=0;i<9;i++){
        const b=i===8?1:msb(i);
        add(t,b); t+=delay(20,38);
        add(t,2|b); t+=delay(20,38);
      }
      add(t,1);
      break;
  }
  return levels;
}

function verify({id,receive},vector,{d,rx,fault}) {
  const {x}=vector;
  assert.equal(fault,0,'unexpected engine fault');
  let pos=0;
  const interval=(n,drive)=>{
    assert(Number.isInteger(n) && n>=0 && pos+n<=d.length,'truncated interval at '+pos);
    for(const end=pos+n;pos<end;pos++)
      if(d[pos]!==drive)
        assert.fail('tick '+pos+' expected OE:value '+drive.toString(16)+' got '+d[pos]?.toString(16));
  };
  // Decode the value from the pins, checking that it remains constant
  // for both halves of the bit and that every other drive matches too.
  const clock=(count,h,base,falling=false)=>{
    let word=0;
    while(count--){
      const bit=d[pos]&1;
      interval(h,base|bit|(falling?2:0));
      interval(h,base|bit|(falling?0:2));
      word=2*word+bit;
    }
    return word;
  };
  const pulse=(n,one,zero,lead,tail)=>{
    let word=0;
    for(let k=0;k<n;k++){
      const bit = Number(d[pos+lead+zero] === (lead?0x10:0x11));
      interval(lead||(bit?one:zero),0x11);
      interval(tail||(bit?one:zero),0x10);
      word=2*word+bit;
    }
    return word;
  };
  if(receive)
    assert.deepEqual(rx,[['psx','ds1302'].includes(id)?reverse(x):x],'captured byte');
  if(passive.has(id)){
    const edges=stimulus(id,vector);
    const last=edges[id==='dht11'?edges.length-2:edges.length-1][0];
    const deadline={psx:24,ssi:15,dht11:100,i2cack:15}[id];
    const done=d.length-1;
    assert(done>=last+2 && done<=last+deadline,'completion outside last edge window');
    if(id==='i2cack'){
      const low=edges.at(-3)[0], ack=d.indexOf(0x10), end=d.indexOf(0,ack);
      assert(ack>=low && ack<=low+10,'ACK assertion outside window');
      assert(end>=last && end<=last+10,'ACK release outside window');
      interval(ack,0); interval(end-ack,0x10);
    }
    interval(d.length-pos,0);
    return;
  }
  switch(id){
    case 'nec':
      interval(900,0x11); interval(450,0x10);
      assert.equal(pulse(16,169,56,56),0xff,'NEC address');
      assert.equal(reverse(pulse(8,169,56,56)),x);
      assert.equal(reverse(pulse(8,169,56,56)),x^255);
      interval(56,0x11); interval(20,0x10);
      break;
    case 'sirc':
      interval(240,0x11); interval(60,0x10);
      assert.equal(reverse(pulse(7,120,60,0,60))>>1,x&127);
      assert.equal(reverse(pulse(5,120,60,0,60))>>3,0x12);
      break;
    case 'jvc':
      interval(840,0x11); interval(420,0x10);
      assert.equal(reverse(pulse(8,158,53,53)),0x37);
      assert.equal(reverse(pulse(8,158,53,53)),x);
      interval(53,0x11); interval(20,0x10);
      break;
    case 'ev1527': {
      interval(30,0x11); interval(930,0x10);
      let word=0;
      for(let i=0;i<24;i++){
        const bit=d[pos+60]&1;
        interval(bit?90:30,0x11); interval(bit?30:90,0x10);
        word=word*2+bit;
      }
      assert.equal(word,0x4b3100+x);
      break;
    }
    case 'ppm':
      for(const t of [0,100,250,350+x%101,550+x%101]){
        interval(t-pos,0x10); interval(30,0x11);
      }
      interval(2000-pos,0x10);
      break;
    case 'oneshot125':
      interval(Math.floor((255+x)*1000/255),0x11); interval(2000,0x10);
      break;
    case 'sk6812': {
      let word=0;
      for(let i=0;i<32;i++){
        const bit=d[pos+26]&1;
        interval(bit?36:18,0x11); interval(bit?39:57,0x10);
        word=word*2+bit;
      }
      assert.equal(word,0x110000+x*256);
      interval(4800,0x10);
      break;
    }
    case 'tm1637':
    case 'pcf8574': {
      interval(5,0); interval(5,0x10);
      const bytes=[];
      for(let i=0;i<(id==='tm1637'?1:2);i++){
        let octet=0;
        for(let k=0;k<8;k++){
          const bit=Number(!(d[pos]&0x10)),mask=bit?0:0x10;
          interval(5,mask|0x20); interval(5,mask);
          octet=2*octet+bit;
        }
        bytes.push(octet);
        interval(5,0x20); interval(5,0);
      }
      interval(5,0x30); interval(5,0x10); interval(5,0);
      if(id==='tm1637') assert.equal(reverse(bytes[0]),0x40|(x&4));
      else assert.deepEqual(bytes,[0x40,x]);
      break;
    }
    case 'hc595':
      assert.equal(clock(16,5,0x70),0x9600+x);
      interval(5,0x70); interval(5,0x74); interval(5,0x70);
      break;
    case 'max7219':
      assert.equal(clock(16,8,0x70),0x300+x);
      interval(8,0x70); interval(8,0x74);
      break;
    case 'mcp4921':
      assert.equal(clock(16,10,0xf8),0x3000+x*16);
      interval(20,0xfc); interval(20,0xf4); interval(20,0xfc);
      break;
    case 'ad9833':
      assert.equal(clock(16,10,0x70,true),0xc000+x*16);
      interval(10,0x76);
      break;
    case 'tlc5940':
      assert.equal(clock(12,5,0xf8),x*16);
      interval(5,0xfc); interval(5,0xf8);
      break;
    case 'p9813': {
      const flag=clock(8,6,0x30);
      const rgb=[clock(8,6,0x30),clock(8,6,0x30),clock(8,6,0x30)];
      assert.deepEqual(rgb,[x,0x5a,0xc3]);
      assert.equal(flag^255,rgb.reduce((a,b)=>4*a+(b>>6),0));
      interval(6,0x30);
      break;
    }
    case 'dualspi': {
      let data=0;
      for(let i=0;i<4;i++){
        const bits=d[pos]&3;
        interval(10,0xf0|bits); interval(10,0xf4|bits);
        data=data*4+bits;
      }
      assert.equal(data,x);
      interval(10,0xf8);
      break;
    }
    case 'dac0832':
      for(const ctl of [12,8,12,4,12]) interval(2,0xf0|ctl|(x&3));
      break;
    case 'irda':
    case 'arinc429':
    case 'uart9':
    case 'sdi12': {
      let data=0;
      const n={irda:10,arinc429:32,uart9:11,sdi12:10}[id];
      for(let i=0;i<n;i++){
        const bit=(d[pos]&1)^Number(['irda','sdi12'].includes(id));
        if(id==='irda'){interval(30,0x11-bit); interval(130,0x10);}
        if(id==='arinc429'){interval(5,0x32-bit); interval(5,0x30);}
        if(id==='uart9') interval(60,0x10+bit);
        if(id==='sdi12') interval(100,0x11-bit);
        data+=bit*2**i;
      }
      if(id==='irda') assert.equal(data,512+x*2);
      if(id==='uart9') assert.equal(data,1536+x*2);
      if(id==='arinc429'){
        assert.equal(parity(data),1);
        assert.equal(data&0x7fffffff,0x60000053+x*1024);
        interval(40,0x30);
      }
      if(id==='sdi12'){
        assert.equal(data&0x2ff,512+(x&127)*2);
        assert.equal(parity(data&511),0);
      }
      break;
    }
    case 'hd44780':
      for(const b of [(x>>4)&3,x&3]){
        interval(1,0xf8|b); interval(1,0xfc|b); interval(1,0xf8|b);
      }
      break;
    case 'hc165':
    case 'nes': {
      const nes=id==='nes', half=nes?6:20, base=nes?0x60:0x64;
      interval(nes?12:20,base^4); interval(half,base);
      for(let i=0;i<8;i++){interval(half,base); interval(half,base|2);}
      interval(half,base);
      break;
    }
    case 'mcp3008':
      assert.equal(clock(17,10,0x70),0x18000);
      interval(10,0x74);
      break;
    case 'ds1302':
      assert.equal(reverse(clock(8,10,0x74)),0x81);
      for(let i=0;i<8;i++){interval(10,0x64);interval(10,0x66);}
      interval(10,0x60);
      break;
    default: assert.fail('no decoder for '+id);
  }
  assert.equal(d.length,pos+1,'duration including HALT');
  interval(1,d[pos-1]);
}
module.exports={stimulus,verify,passive};
