'use strict';
const fs=require('node:fs'),path=require('node:path');
const {compact,emit}=require('../../ev');
const {merge,exchange}=require('./book');
const {schedule,hold}=require('./schedule');
const {bots,strength,encode,scenario,tape,clock,period,initialCash,initialMid}=require('./policy');

// P0 doubles as a one-bit position latch and a local TX scratchpad.
// The synchronized previous values survive t=0,1 even if a source chip
// starts one clock earlier. No current order depends on a future print.
function bot(i,depth=3){
  const {period}=schedule(depth);
  const src=['; t0 read held position, t1 peer or last market observation',
    'branch 0 1 long'];
  for(const held of [0,1]){
    if(held)src.push('long:');
    src.push('branch 3 1 signal'+held);
    for(const other of [0,1]){
      if(other)src.push('signal'+held+':');
      const label='on'+held+other;
      src.push('step 5 0 1 '+(bots[i].tape==='up'?'lsb':'msb')+' 0','branch 0 1 '+label);
      for(const x of [0,1]){
        if(x)src.push(label+':');
        // Both order wires are idle low at t=31.
        src.push('step 23 '+held+' 1','branch 1 0 send'+held+strength(i,held,x,other));
      }
    }
  }
  for(const held of [0,1]){
    const side=1<<(1+held);
    for(const rank of [0,1,2]){
      src.push('send'+held+rank+':');
      if(rank===1)src.push('step 10 '+held+' 7','step 9 '+(held|side)+' 7');
      else src.push('step 19 '+(held|(rank?side:0))+' 7');
      src.push('branch 0 '+held+' settle'+held);
    }
  }
  for(const held of [0,1]){
    const pin=1+held;
    // Save the old position. Majority vote in the three clocks before
    // the new position is written, 20 clocks before the row ends.
    src.push('settle'+held+':',...hold(period-75,held,1,' lit 0 p0'),
      'branch '+pin+' 1 first'+held,
      'branch '+pin+' 1 mixed'+held,
      'branch 0 '+held+' store'+held,
      'first'+held+':','branch '+pin+' 0 mixed'+held,
      'branch 0 '+held+' store'+(1-held),
      'mixed'+held+':','branch '+pin+' 1 store'+(1-held),
      'store'+held+':','step 6 '+held+' 1','step 13 '+held+' 1 lit 0 p0','halt');
  }
  return src.join('\n')+'\n';
}
function height(n){return 3-Math.floor(Math.log2(n));}
function roles(){
  const book=Array.from({length:7},(_,j)=>'merge'+height(j+1));
  return ['exchange',...book,...book,...bots.map((_,i)=>'bot'+i),'lag'];
}
function sources(){
  const src={exchange:exchange(),lag:'step 239 0 1 lsb 0\nhalt\n'};
  for(let h=1;h<=3;h++)src['merge'+h]=merge(h);
  bots.forEach((_,i)=>src['bot'+i]=bot(i));
  return src;
}
function row(t,mid,previous){
  const tx=encode(mid,previous);
  // Every bot gets exactly the same two-bit observation. The only
  // per-router input is a bit of the public rotating tie schedule.
  return roles().map(role=>role.startsWith('merge')?(t>>>(Number(role.at(-1))-1))&1:
    role==='exchange'?0:tx);
}
function build(dir,prices=tape){
  const images={};
  if(dir)fs.mkdirSync(dir,{recursive:true});
  for(const [name,source] of Object.entries(sources())){
    images[name]=compact(source).words;
    if(dir){
      fs.writeFileSync(path.join(dir,name+'.ev'),source);
      emit(path.join(dir,name),images[name]);
    }
  }
  if(dir){
    const write=(name,array)=>fs.writeFileSync(path.join(dir,name+'.hex'),
      array.map(v=>v.toString(16)).join('\n')+'\n');
    write('images',roles().flatMap(name=>{
      const w=images[name];return [w.length,...w,...Array(64-w.length).fill(0)];
    }));
    write('rows',prices.flatMap((mid,t)=>row(t,mid,prices[t-1]??initialMid)));
  }
  return images;
}
function report(images,rounds){
  return {clock,period,initialCash,initialMid,
    bots:bots.map(({name,strategy,watch,initial},i)=>({name,strategy,watch,initial,words:images['bot'+i].length})),
    rounds};
}
module.exports={bot,sources,roles,row,height,build,report};
if(require.main===module){
  const dir=path.resolve(__dirname,'../../out/market/fixture');
  const images=build(dir);
  console.log(dir,Object.fromEntries(Object.entries(images).map(([k,v])=>[k,v.length])));
  fs.writeFileSync(path.join(dir,'expected.json'),JSON.stringify(report(images,scenario()),null,2)+'\n');
}
