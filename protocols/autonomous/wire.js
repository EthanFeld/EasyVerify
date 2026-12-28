'use strict';
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {compact,emit}=require('../../ev');
const {transaction}=require('../usb');
const {build,rows}=require('../usb/live');

// Pass measured CRC bits through the existing live USB codec. The receiver
// only judges line coding. The separate fixed 112.4 peer must reject the
// damaged request, then respond to the next clean one with the same image.
module.exports=function wire(dir,rtl,run,packets,valid) {
  const {serializer,feeder,receiver}=build(dir);
  const fixed=compact(transaction(112,4).device).words;
  emit(path.join(dir,'fixed'),fixed);
  const lines=packets.map((packet,i)=>{
    const b=rows(packet);
    const peer=i<3?(i===1?2:1):0;
    return [b.length,peer,-1,0,...b.map(x=>x.toString(16))].join(' ');
  });
  fs.writeFileSync(path.join(dir,'vectors.txt'),[packets.length,...lines,''].join('\n'));
  run('iverilog',['-g2012','-s','tb_live','-o','usb.vvp',
    '-Ptb_live.SERIAL='+serializer.length,'-Ptb_live.FEED='+feeder.length,
    '-Ptb_live.RECEIVE='+receiver.length,'-Ptb_live.DEVICE='+fixed.length,...rtl,
    path.resolve(__dirname,'../target/tb_target.v'),path.resolve(__dirname,'../usb/live/tb_live.sv')]);
  assert.match(run('vvp',['usb.vvp','+HALF=8333']),/PASS live serializer/);
  const traces=fs.readFileSync(path.join(dir,'wire.txt'),'utf8').trim().split(/\r?\n/);
  function decode(role) {
    const row=traces.shift();
    assert(row?.startsWith(role+' '),'expected '+role+' to own the bus');
    const cells=Array.from(row.slice(2),Number);
    assert.deepEqual(cells.slice(-3),[0,0,2]);
    let previous=2,ones=0;
    const raw=[],slots=[];
    for(const cell of cells.slice(0,-3)) {
      assert(cell===1 || cell===2);
      const bit=Number(cell===previous);
      previous=cell;
      if(ones===6) {
        assert.equal(bit,0,'missing stuff transition');
        slots.push(0);
        ones=0;
      } else {
        raw.push(bit);
        slots.push(2+bit);
        ones=bit?ones+1:0;
      }
    }
    assert.notEqual(ones,6);
    assert.deepEqual(raw.slice(0,8),[0,0,0,0,0,0,0,1]);
    return {packet:raw.slice(8),slots};
  }
  for(const [i,expected] of packets.entries()) {
    const {packet,slots}=decode('S');
    assert.deepEqual(packet,expected,'wire content '+i);
    const pid=packet.slice(0,8).reduceRight((x,b)=>x*2+b,0);
    assert(pid===0x69 || pid===0xc3);
    assert.equal(valid(pid===0x69?5:16,packet.slice(8)),i!==1,'wire CRC '+i);
    if (i===0 || i===2) assert.deepEqual(decode('D').packet,[0,1,0,1,1,0,1,0]);
    assert.equal(traces.shift(),'R '+slots.join(''));
  }
  assert.equal(traces.length,0);
  console.log('PASS',packets.length,'CRC readbacks via USB serializer and receiver, NAK/silence/NAK');
};
