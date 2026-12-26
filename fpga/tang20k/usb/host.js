'use strict';
// A scripted host with known descriptor bytes. No expected answer is put in
// the FPGA's ROM. Decode raw wire samples again on the PC after the run.
const assert=require('node:assert/strict');
const {token,encode,data}=require('../../../protocols/usb');
const bits=b=>Array.from({length:8},(_,i)=>(b>>>i)&1);
const octets=a=>Array.from({length:a.length/8},(_,i)=>
  a.slice(i*8,i*8+8).reduce((n,b,k)=>n|(b<<k),0));
const tok=(pid,addr,ep=0)=>[pid,...octets(token(addr,ep)).slice(1)];
const packet=(payload,odd)=>[odd?0x4b:0xc3,...octets(data(payload)).slice(1)];
const hex=s=>Array.from(Buffer.from(s.replaceAll(' ',''),'hex'));
const device=hex('12 01 10 01 00 00 00 08 09 12 01 00 00 01 00 01 00 01');
const config=hex('09 02 12 00 01 01 00 c0 00 09 04 00 00 00 ff 00 00 00');
function trace(){
  const frames=[];
  let addr=0,cfg=0,label;
  function send(tx,rx=[],badStuff=false){
    const line=encode(tx.flatMap(bits)).slice(0,-3);
    if(badStuff){
      const k=line.findIndex((v,i)=>i>6 && line.slice(i-7,i).every(x=>x!==v));
      assert(k>=0); line[k]^=3;
    }
    frames.push({label,tx,rx,line,addr,cfg,badStuff});
  }
  const ack=[0xd2];
  const status=()=>{send(tok(0xe1,addr));send(packet([],true),ack);};
  function setup(name,kind,req,value,length,idx=0){
    label=name;
    send(tok(0x2d,addr));
    send(packet([kind,req,value&255,value>>8,idx&255,idx>>8,length,0]),ack);
  }
  function read(name,kind,req,value,size,bytes,idx=0,retry=false){
    setup(name,kind,req,value,size,idx);
    for(let i=0;i<Math.min(size,bytes.length);i+=8){
      const p=packet(bytes.slice(i,Math.min(i+8,size)),!(i&8));
      send(tok(0x69,addr),p);
      if(!i && retry) send(tok(0x69,addr),p);
      send(ack);
    }
    status();
  }
  read('probe',128,6,256,8,device);
  setup('address',0,5,37,0);
  send(tok(0x69,0),packet([],true));
  // Omit ACK, a lost status packet must not commit the new address.
  send(tok(0x69,0),packet([],true));
  addr=37; send(ack);
  label='old address'; send(tok(0x69,0));
  label='wrong endpoint'; send(tok(0x69,addr,1));
  label='bad PID'; send(tok(0x79,addr));
  label='bad CRC5'; const corrupt=tok(0x69,addr);corrupt[2]^=8;send(corrupt);
  label='bad CRC16'; send(tok(0x2d,addr));
  const broken=packet([0,5,99,0,0,0,0,0]); broken[10]^=4;send(broken);
  label='bad stuffing'; send(tok(0x2d,addr));
  send(packet([128,6,0,1,0,0,255,0]),[],true);
  read('device',128,6,256,18,device,0,true);
  read('config prefix',128,6,512,9,config);
  read('config',128,6,512,255,config);
  read('language',128,6,768,255,[4,3,9,4]);
  read('product',128,6,769,255,[22,3,...Buffer.from('EasyVerify','utf16le')],0x409);
  read('device status',128,0,0,2,[1,0]);
  read('unconfigured',128,8,0,1,[0]);
  setup('set configuration',0,9,1,0);send(tok(0x69,addr),packet([],true));
  cfg=1;send(ack);
  read('configured',128,8,0,1,[1]);
  setup('unsupported',0x80,6,0x0600,10);send(tok(0x69,addr),[0x1e]);
  for (const n of [0,0xffff,0x55aa,0xdea7]){
    const a=n&255,b=n>>8;
    read('challenge '+n.toString(16),192,66,n,4,[a,b,255-a,255-b]);
  }
  assert(frames.length<128);
  return frames;
}
function verify(frame,buffer) {
  const b=Buffer.from(buffer);
  assert.equal(b.length,20);
  const n=b[16]>>>1, latency=b[17]+((b[18]&1)<<8);
  assert.equal(b[16]&1,0);
  assert.equal(b[18]>>>1,frame.badStuff?0:64,'line, timing or receiver error');
  assert.equal(b[19],frame.addr+128*frame.cfg,'device state');
  assert(n ? latency>=40 && latency<=260 : latency===400,'turnaround after J');
  const expected=frame.rx.length?encode(frame.rx.flatMap(bits)).slice(0,-3):[];
  assert.equal(n,expected.length,'length of response in bit cells');
  const measured=Array.from({length:n},(_,i)=>2-((b[i>>3]>>(i&7))&1));
  assert.deepEqual(measured,expected,'unexpected NRZI, bit stuffing or payload');
  return {cells:n,latency};
}
module.exports={trace,verify};
