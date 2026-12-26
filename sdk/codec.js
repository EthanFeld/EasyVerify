'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {crc32}=require('node:zlib');
const {validateImage}=require('./analyze');

function pack(words) {
  validateImage(words);
  const bytes=Buffer.alloc(4*words.length);
  words.forEach((word,i)=>bytes.writeUInt32LE(word,4*i));
  return bytes;
}
function unpack(data) {
  if (!(data instanceof Uint8Array) || data.length===0 || data.length%4 || data.length>256)
    throw Error('Expected 1..64 complete little-endian words');
  const bytes=Buffer.from(data);
  const words=Array.from({length:bytes.length/4},(_,i)=>bytes.readUInt32LE(4*i));
  validateImage(words);
  return words;
}
function readImage(file) {
  const data=fs.readFileSync(file);
  const ext=path.extname(file).toLowerCase();
  if (ext==='.bin') return unpack(data);
  const source=data.toString('utf8');
  if (ext==='.ev') return require('../ev').compact(source).words;
  if (ext!=='.hex') throw Error('Expected .ev, .bin or .hex');
  const words=source.trim().split(/\s+/).map((word,index)=>{
    if (!/^[0-9a-f]{8}$/i.test(word)) throw Error('Invalid hex word at PC '+index);
    return parseInt(word,16);
  });
  pack(words);
  return words;
}
function bytes(text,label,allowEmpty=false) {
  if (typeof text!=='string' || text.length>128 || !(allowEmpty || text.length) || !/^(?:[a-fA-F0-9]{2})*$/.test(text))
    throw Error(label+' must be '+(allowEmpty?'0':'1')+'..64 bytes of hexadecimal data');
  return [...Buffer.from(text,'hex')];
}
function decoded(rx,order) {
  return Buffer.from(rx.map(x=>{
    if (order==='raw') return x;
    let b=0;
    for (let i=0;i<8;i++) b=(b<<1)|(x>>i&1);
    return b;
  })).toString('hex');
}
function devicePacket(images,lanes,clockHz) {
  const format='easyverify-device-v1';
  const encoded=images.map((words,i)=>({image:pack(words).toString('hex'),
    tx:lanes[i].tx.toLowerCase(),rx:lanes[i].rx}));
  const text=[format,clockHz,...encoded.flatMap(l=>[l.image,l.tx,l.rx])].join('\n')+'\n';
  return {format,clockHz,lanes:encoded,crc32:crc32(text).toString(16).padStart(8,'0')};
}
module.exports={pack,unpack,readImage,bytes,decoded,devicePacket};
