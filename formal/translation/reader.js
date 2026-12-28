'use strict';
// Independent source grammar and binary reader. No dependencies on ev.js,
// the assembler, basic-block partitioner, optimizer or simulators.
const assert=require('node:assert/strict');
function number(token,lo,hi){
  assert(/^(?:\d+|0[xX][0-9a-fA-F]+|0[bB][01]+)$/.test(token),'expected unsigned integer, got '+token);
  const n=Number(token);
  assert(n>=lo&&n<=hi,'out of range '+token);
  return n;
}
function parse(text){
  const out=[],labels=new Map();
  let body=null,times;
  for(const [idx,line] of text.split('\n').entries()){
    const code=line.split(';',1)[0].trim();
    if(!code)continue;
    const [op,...v]=code.split(/\s+/);
    const loc='line '+(idx+1)+' '+code;
    if(/^[A-Za-z_]\w*:$/.test(code)){
      const name=code.slice(0,-1);
      assert(!body&&!labels.has(name),loc);
      labels.set(name,out.length);
    }else if(op==='.times'){
      assert(!body&&v.length===1,loc);
      times=number(v[0],1,64);body=[];
    }else if(op==='.end'){
      assert(body?.length&&!v.length,loc);
      for(let j=0;j<times;j++)out.push(...body);
      body=null;
    }else{
      const dest=body||out;
      if(op==='halt'&&!v.length) dest.push({op});
      else if((op==='branch'||op==='wait')&&v.length===3){
        dest.push({op,pin:number(v[0],0,3),high:number(v[1],0,1),
          ...(op==='wait'?{limit:number(v[2],1,65536)}:{label:v[2]})});
      }else if(op==='step'&&v.length>=3&&v.length<=6){
        const [duration,value,enable,mode='lit',rotate='0',sample='-']=v;
        assert(['lit','lsb','msb','od'].includes(mode)&&/^(?:-|p[0-3])$/.test(sample),loc);
        dest.push({op,ticks:number(duration,1,512),v:number(value,0,15),e:number(enable,0,15),
          mode,rot:number(rotate,0,1),sample:sample==='-'?null:Number(sample[1])});
      }else throw Error(loc);
    }
    assert(out.length<=512&&(!body||body.length<=512),'source too long');
  }
  assert(!body&&out.at(-1)?.op==='halt','incomplete source');
  for(const ins of out)if(ins.op==='branch'){
    ins.target=labels.get(ins.label);
    // Source labels are unbounded by the six-bit physical address. The
    // extended I2C linker relocates them after compacting each region.
    assert(ins.target<out.length,'invalid source target '+ins.label);
  }
  return out;
}
function read(bytes){
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length%4===0&&bytes.length<=256,'bad byte count');
  const words=[];
  let span=0;
  for(let i=0;i<bytes.length;i+=4){
    const w=bytes.readUInt32LE(i);
    const op=['step','wait','branch','halt'][w>>>30];
    const ins={op,w};
    if(op==='step'){
      const back=(w>>13)&7,extra=(w>>9)&15;
      assert(((w>>16)&7)<=4&&back<=(extra?span:0),'bad STEP');
      Object.assign(ins,{back,extra,ticks:(w&511)+1,delta:w&0x80000?(w&0x200000?7:1):0});
    }else if(op==='branch'){
      assert(!(w&0x07ffffc0)&&(w&63)<bytes.length/4,'bad BRANCH');
      ins.target=w&63;
    }else if(op==='wait')assert(!(w&0x07ff0000),'bad WAIT');
    else assert(w===0xc0000000,'bad HALT');
    span=(op==='wait'||(op==='step'&&!ins.extra))?span+1:0;
    words.push(ins);
  }
  assert(words.at(-1).op==='halt','missing HALT');
  return words;
}
module.exports={parse,read};
