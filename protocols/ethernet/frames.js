'use strict';
// Byte-oriented reference. No RTL state, firmware tables or DUT CRC code.
const preamble=Buffer.from('55555555555555d5','hex');
const positive=1, negative=2;

function bytes(x,label) {
  if (Buffer.isBuffer(x)) return x;
  if (x instanceof Uint8Array) return Buffer.from(x);
  if (Array.isArray(x)) {
    for (const value of x)
      if (!Number.isInteger(value) || value<0 || value>255) throw Error('Invalid byte in '+label);
    return Buffer.from(x);
  }
  throw Error('Expected bytes for '+label);
}
function address(value) {
  if (typeof value==='string') {
    if (!/^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(value)) throw Error('Invalid MAC address');
    return Buffer.from(value.replaceAll(':',''),'hex');
  }
  const data=bytes(value,'MAC address');
  if (data.length!==6) throw Error('Expected six MAC address bytes');
  return data;
}
function body({dst,src,type,payload=Buffer.alloc(0)}) {
  if (!Number.isInteger(type) || type<0x0600 || type>0xffff) throw Error('Invalid EtherType');
  const data=bytes(payload,'payload');
  if (data.length>1500) throw Error('Payload exceeds 1500 bytes');
  const header=Buffer.alloc(14);
  address(dst).copy(header);
  address(src).copy(header,6);
  header.writeUInt16BE(type,12);
  return Buffer.concat([header,data]);
}

// Reflected CRC-32/ISO-HDLC. The complemented result goes onto the wire
// least-significant byte first. The first FCS bit follows the last pad bit.
function crc32(input) {
  let crc=0xffffffff;
  for (const octet of bytes(input,'CRC input')) {
    crc^=octet;
    for (let n=0;n<8;n++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return ~crc>>>0;
}
function checkedBody(input) {
  const data=bytes(input,'frame body');
  if (data.length<14 || data.length>1514) throw Error('Expected a 14..1514 byte frame body');
  return data;
}
function encode(input) {
  const data=checkedBody(input);
  const wire=Buffer.alloc(8+Math.max(60,data.length)+4);
  preamble.copy(wire);
  data.copy(wire,8);
  wire.writeUInt32LE(crc32(wire.subarray(8,-4)),wire.length-4);
  return wire;
}
function decode(input) {
  const wire=bytes(input,'wire packet');
  if (wire.length<72 || wire.length>1526) throw Error('Invalid Ethernet wire length');
  if (!wire.subarray(0,8).equals(preamble)) throw Error('Bad preamble or SFD');
  const data=wire.subarray(8,-4);
  if (wire.readUInt32LE(wire.length-4)!==crc32(data)) throw Error('Bad Ethernet FCS');
  // Ethernet II cannot infer where upper-layer payload ends and padding starts.
  return Buffer.from(data);
}

// An ideal half-cell takes three 60 MHz ticks. Idle, link pulses, end
// signalling and clock acquisition are outside this aligned line-code oracle.
function symbols(input) {
  const data=bytes(input,'wire packet');
  const out=Buffer.alloc(data.length*16);
  let pos=0;
  for (const octet of data) for (let n=0;n<8;n++) {
    const one=(octet>>n)&1;
    out[pos++]=one?negative:positive;
    out[pos++]=one?positive:negative;
  }
  return out;
}
function unsymbols(input) {
  const data=bytes(input,'Manchester half-cells');
  if (!data.length || data.length%16) throw Error('Partial or empty Manchester byte');
  const out=Buffer.alloc(data.length/16);
  for (let i=0;i<data.length;i+=2) {
    const a=data[i], b=data[i+1];
    if ((a!==negative && a!==positive) || b!==3-a)
      throw Error('Invalid Manchester transition at bit '+i/2);
    if (b===positive) out[i>>4]|=1<<((i>>1)&7);
  }
  return out;
}

function corpus() {
  // Request the MAC for 192.0.2.2 from 192.0.2.1 (documentation network).
  const arp=body({dst:'ff:ff:ff:ff:ff:ff',src:'02:00:00:00:00:01',type:0x0806,
    payload:Buffer.from('0001080006040001020000000001c0000201000000000000c0000202','hex')});
  let state=0x43b8cf57;
  function random(n) {
    const out=Buffer.alloc(n);
    for (let i=0;i<n;i++) {
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      out[i]=state>>>24;
    }
    return out;
  }
  const payloads=[Buffer.alloc(0),Buffer.alloc(45),Buffer.alloc(46,255),
    Buffer.alloc(47,0x55),Buffer.from(Array.from({length:256},(_,i)=>i)),random(1499),random(1500)];
  return [arp,...payloads.map((payload,i)=>body({
    dst:[2,0,0,0,1,8-i],src:[2,0,0,0,0,i+1],type:0x88b5+(i&1),payload
  }))];
}

// Classic little-endian pcap with LINKTYPE_ETHERNET and no FCS. Timestamps
// are synthetic starts separated by wire time plus 96 bit times, rounded
// up to whole microseconds. Packet content comes entirely from the caller.
function pcap(bodies) {
  if (!Array.isArray(bodies)) throw Error('Expected an array of frame bodies');
  const header=Buffer.alloc(24);
  header.writeUInt32LE(0xa1b2c3d4);
  header.writeUInt16LE(2,4);
  header.writeUInt16LE(4,6);
  header.writeUInt32LE(65535,16);
  header.writeUInt32LE(1,20);
  const chunks=[header];
  let us=0;
  for (const input of bodies) {
    const data=checkedBody(input), record=Buffer.alloc(16);
    record.writeUInt32LE(Math.floor(us/1000000));
    record.writeUInt32LE(us%1000000,4);
    record.writeUInt32LE(data.length,8);
    record.writeUInt32LE(data.length,12);
    chunks.push(record,data);
    us+=Math.ceil((8+Math.max(60,data.length)+4+12)*8/10);
  }
  return Buffer.concat(chunks);
}

function main(args) {
  const fs=require('node:fs'), path=require('node:path');
  let frames;
  if (!args.length) frames=corpus();
  else {
    const [dst,src,type,payload='']=args;
    if (args.length<3 || args.length>4 || !/^[a-f0-9]{4}$/i.test(type) ||
        !/^(?:[a-f0-9]{2})*$/i.test(payload))
      throw Error('Usage: node protocols/ethernet/frames.js [DST_MAC SRC_MAC TYPE_HEX [PAYLOAD_HEX]]');
    frames=[body({dst,src,type:parseInt(type,16),payload:Buffer.from(payload,'hex')})];
  }
  const dir=path.resolve(__dirname,'../../out/ethernet',args.length?'custom':'reference');
  fs.mkdirSync(dir,{recursive:true});
  const padded=frames.map((input,i)=>{
    const wire=encode(input), decoded=decode(wire);
    const stem=path.join(dir,'frame-'+i);
    fs.writeFileSync(stem+'.body.bin',input);
    fs.writeFileSync(stem+'.wire.bin',wire);
    console.log(i,input.length+' body bytes, '+wire.length+' on wire, FCS bytes '+wire.subarray(-4).toString('hex'));
    return decoded;
  });
  fs.writeFileSync(path.join(dir,'frames.pcap'),pcap(padded));
  console.log('Reference files in',dir);
}
module.exports={body,crc32,encode,decode,symbols,unsymbols,corpus,pcap};
if (require.main===module) {
  try { main(process.argv.slice(2)); }
  catch(e) { console.error(e.message);process.exitCode=1; }
}
