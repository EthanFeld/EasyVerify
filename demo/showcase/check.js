'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const dir=path.resolve(__dirname,'../../out/showcase');
const read=name=>fs.readFileSync(path.resolve(__dirname,name),'utf8');
const [story,page]=Array.from(read('index.html').matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g),m=>m[1]);
const {cut,names,frame,draw,traces,usb,answers,dataBits,dPlus}=vm.runInNewContext(
  story+'\n;({cut,names,frame,draw,traces,usb,answers,dataBits,dPlus})');
const inputs=require('../../challenge/results.json');
assert.equal(inputs.runID,'51756246359');
assert.equal(inputs.results.reduce((n,v)=>n+v.ticks,0),216135);
assert.equal(inputs.results.filter(v=>v.sourceWords>64).length,5);
assert.equal(inputs.results.length,draw.length);
const key=s=>s.toLowerCase().replace('²','2').replace(/^1-/,'one').replace(/\W/g,'');
inputs.results.forEach(({name,sourceWords,words},i)=>{
  assert.equal(key(draw[i][0]),name);
  assert.equal(draw[i][1],sourceWords);
  assert.equal(draw[i][2],words);
});
const rtl=JSON.parse(read('../proof/index.html').match(/const records=(.+);/)[1]).vela;
traces.forEach((trace,i)=>{
  const p1=rtl.images[i].traces[4].bus.match(/..../g).slice(0,40).map(c=>(parseInt(c[0],16)>>1)&1);
  assert.equal(p1.join(''),trace);
});
assert.equal(Array.from(traces[0]).findIndex((v,i)=>v!==traces[1][i]),29);
const polls=require('../../fpga/tang20k/'+require('../../fpga/tang20k/run.json').capture.file).history[0].records;
assert.equal(polls.length,32);
for(const poll of polls){
  const raw=Buffer.from(poll.rawHex,'hex');
  usb.forEach(([name,host,device],i)=>{
    assert.equal(host,raw.readUInt16LE(10+i*7),name);
    assert.equal(device,raw.readUInt16LE(12+i*7),name);
  });
}
const live=require('../../protocols/usb/live');
const bus=require('../../protocols/usb');
const images=live.build();
assert.equal(images.serializer.length,62);
assert.equal(images.receiver.length,58);
const ff=bus.data([255]);
assert.equal(live.raw(ff).slice(13,25).join(''),dataBits.replace('S',''));
assert.equal(bus.encode(ff).slice(13,26).map(sym=>sym&1).join(''),dPlus);
assert.equal(dataBits.indexOf('S'),7);
const board=require('../../fpga/tang20k/cluster/EVB-20261226185656490.json');
assert.equal(board.clockHz,27000000);
assert.equal(board.settings.baudRate,115200);
assert.deepEqual(board.errors,[]);
assert.equal(board.records.length,259);
assert.equal(answers.length,512);
board.records.forEach((row,i)=>{
  assert.equal(row.ok,true);
  assert.equal(row.kind,i===0?'ping':i===257?'timeout':i===258?'recovery':'vote');
  const v=i===0?90:i===257?255:i===258?3:i-1;
  assert.equal(row.input,v);
  const pkt=Buffer.from(row.raw,'hex');
  assert.equal(pkt.length,10);
  assert.equal(pkt.toString('ascii',0,3),'EVB');
  assert.equal(pkt[3],i===257?255:i===258?0:i%256);
  assert.equal(pkt[4],v);
  assert.equal(pkt.reduce((x,y)=>x^y,0),0);
  assert.equal(pkt[8],i===257?0xe1:0xac);
  let expected=0;
  for(let k=0;k<8;k++){
    const rotated=((v>>k)|(v<<(8-k)))&255;
    if((rotated&15)&&(rotated&240))expected|=1<<k;
  }
  assert.equal(pkt[5],i===257?0:expected);
  if(row.kind==='vote')assert.equal(answers.slice(v*2,v*2+2),row.raw.slice(10,12));
  if(row.kind==='recovery')assert.equal(pkt[5],0x22);
});
assert.equal(cut.at(-1),180);
assert.equal(names.length,cut.length-1);
const controls=new Map();
const context={fillRect(){},beginPath(){},arc(){},fill(){},stroke(){},moveTo(){},lineTo(){},fillText(msg){assert.ok(String(msg).length)}};
const document={getElementById(id){
 if(!controls.has(id))controls.set(id,{getContext(){return context},add(){}});
 return controls.get(id)
}};
vm.runInNewContext(story+'\n'+page+'\nfor(let i=0;i<=180;i++)go(i)',{document,Option:class{},performance:{now:()=>0}});
const mode=process.argv[2],fps=20;
if(mode && !['--stills','--video'].includes(mode))throw Error('expected --stills or --video');
if(mode){
 fs.mkdirSync(dir,{recursive:true});
 const out=fs.openSync(path.join(dir,'showcase.frames'),'w');
 fs.writeSync(out,fps+'\n');
 const frames=mode==='--stills'?names.map((_,i)=>cut[i]+.87*(cut[i+1]-cut[i])):Array.from({length:fps*180},(_,i)=>i/fps);
 try{
   for(const t of frames){
     const lines=[];
     frame(t,(...args)=>{
       const line=args.map(v=>typeof v==='number'?Math.round(v*100)/100:v).join(' ');
       if(!/^[RLOT] [0-9a-f]{6} /.test(line)||/NaN|undefined/.test(line))throw Error(line);
       lines.push(line);
     });
     fs.writeSync(out,lines.join('\n')+'\nF\n');
   }
 } finally {fs.closeSync(out)}
 console.log(frames.length+' frames in '+dir);
}
console.log('PASS 180 seconds, '+names.length+' chapters, Vela traces, draw, USB symbols, 32 polls, 2,048 FPGA votes and recovery');
