'use strict';
// All value-dependent work before the launch is field packing.
// No polynomial, stuffing schedule, check bits or transition data here.
const fs=require('node:fs'), path=require('node:path');
const {compact,emit}=require('../../ev');
const {plan}=require('./slices');
const live=require('../usb/live');
const {fold,judge}=require('./receive');

function rows(packet) {
  if (!packet||!['DATA0','IN'].includes(packet.kind)) throw Error('expected IN or DATA0');
  const token=packet.kind==='IN';
  const valid=(n,limit)=>Number.isInteger(n)&&n>=0&&n<limit;
  const bits=(n,len)=>Array.from({length:len},(_,i)=>(n>>>i)&1);
  let body;
  if(token){
    if(!valid(packet.address,128)||!valid(packet.endpoint,16))throw Error('bad IN address or endpoint');
    body=bits(packet.address,7).concat(bits(packet.endpoint,4));
  }else{
    if(!Array.isArray(packet.payload)||packet.payload.length>8||
        Array.from(packet.payload).some(b=>!valid(b,256)))throw Error('expected 0..8 DATA0 bytes');
    body=packet.payload.flatMap(b=>bits(b,8));
  }
  const tx=[];
  for(const octet of [0x80,token?0x69:0xc3])
    for(let i=0;i<8;i+=2)tx.push(2|(((octet>>>i)&3)<<2));
  for(let i=0;i<body.length;i+=3){
    let row=0;
    for(let j=0;j<3&&i+j<body.length;j++)row|=(1|(body[i+j]<<1))<<(2*j);
    tx.push(row);
  }
  // One constant row instructs the framer to drain 5 or 16 bits and end.
  tx.push(token?0x10:0x04);
  return tx;
}

function images(){
  const slices=[...plan(16),...plan(5)];
  return {
    frame:fs.readFileSync(path.join(__dirname,'frame.ev'),'utf8').replace(/\r\n/g,'\n'),
    serializer:live.serializer(),receiver:live.receiver(),fold:fold(),judge:judge(),
    ...Object.fromEntries(slices.map(({source},i)=>['c'+i,source]))
  };
}

function build(dir){
  const sources=images();
  const words={};
  if(dir)fs.mkdirSync(dir,{recursive:true});
  for(const [name,src] of Object.entries(sources)){
    words[name]=compact(src).words;
    if(dir){
      const stem=path.join(dir,name);
      fs.writeFileSync(stem+'.ev',src);
      emit(stem,words[name]);
    }
  }
  return words;
}
if(require.main===module){
  const dir=path.resolve(__dirname,'../../out/stream');
  const fw=build(dir);
  console.log('Image words',Object.fromEntries(Object.entries(fw).map(([k,v])=>[k,v.length])));
  console.log('Output',dir);
}
module.exports={rows,images,build};
