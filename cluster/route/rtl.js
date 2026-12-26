'use strict';
// One RTL execution per scenario. Never consult the program checker for
// expected data. The scorer sees only the input stream and leaf RX bytes.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {work,run,root} = require('../fabric/tools');
const {compile} = require('./program');
const {build,examples} = require('./calendar');
const {load} = require('../run');
const full = process.argv.includes('--full');
const cwd = work('route-rtl');
const ops = ['prefix','grant','prefix-or','prefix-and','prefix-xnor'];
// [RUN skew class, additional pad registers]. 3 selects a mixed pattern.
const schedules = [[0,0],[0,1],[1,0],[2,0],[1,2],[2,2],[3,3],[4,2],[5,2]];
const sensors=[0,1,0,2,0,1,0,3];

function traffic(n,op,fault) {
  const batches=[], all=(1<<n)-1;
  const add=(masks,i)=>batches.push({masks,timing:schedules[i%schedules.length]});
  if(op==='sensors') {
    // All 16 masks at each calendar slot, then 64 fully contended
    // rows straddling the last refill. Each class should saturate.
    let row=0;
    [3,64,9,7,17,3,2,64,23].forEach((len,j)=>
      add(Array.from({length:len},()=>Math.min(15,Math.floor(row++/8))),j));
    assert.equal(row,192);
    return batches;
  }
  if(fault) {
    if(fault===3) add([all,all],7);
    else add(Array(2*n).fill(all),6);
    return batches;
  }
  if(n<=8) {
    // With repeats, every mask appears at every phase. Otherwise each
    // mask appears once. No phase input is used by prefix scans.
    const repeats=op==='grant' && (full || n<=4) ? n : 1;
    const count=(all+1)*repeats;
    for(let base=0;base<count;base+=64)
      add(Array.from({length:Math.min(64,count-base)},(_,i)=>Math.floor((base+i)/repeats)),base/64);
  }
  if(n>=8 && (op==='grant' || op==='prefix' || n===16)) {
    // Different burst lengths make the external phase cross refills.
    // Repeating contenders, sparse traffic, one persistent requester.
    [3,64,2*n+1,n,2*n,n+1,2*n+3,n,n].forEach((len,j)=>{
      const vectors=Array.from({length:len},(_,i)=>{
        const one=1<<(i%n);
        return [all,all,one,all^one,i%2?0:all,1,((i*2599+89)&all)|2,all,all][j];
      });
      add(vectors,j);
    });
  }
  return batches;
}

function score(n,op,input,rx) {
  if(op==='grant' || op==='sensors') {
    let windows=0,worst=0;
    const weighted=op==='sensors';
    const bounds=weighted?[2,4,8,8]:Array(n).fill(n);
    const perClient=Array(n).fill(0);
    const waiting=Array(n).fill(0);
    for(const [r,result] of rx.entries()) {
      assert.equal(result&(result-1),0,'collision at row '+r);
      assert.equal(result&~input[r],0,'granted nonrequester at row '+r);
      assert.equal(!!result,!!input[r],'empty or lost grant at row '+r);
      for(let i=0;i<n;i++) {
        const bit=1<<i;
        if(input[r]&bit) {
          waiting[i]++;
          worst=Math.max(worst,waiting[i]);
          perClient[i]=Math.max(perClient[i],waiting[i]);
          if(result&bit) waiting[i]=0;
          assert(waiting[i]<bounds[i],'starved client '+i+' at row '+r);
        } else waiting[i]=0;
      }
      if(r>=(weighted?8:n)-1) windows++;
    }
    // Enumerate ranks from best to worst, independently of the SV
    // interval oracle. The phase advances across the entire stream.
    for(const [r,mask] of input.entries()) {
      let selected=0;
      const phase=weighted?sensors[r%8]:r%n;
      for(let rank=0;rank<n && !selected;rank++)
        selected=mask&(1<<(rank^phase));
      assert.equal(rx[r],selected,'wrong owner at row '+r);
    }
    if(n>=8) assert.equal(worst,n,'did not reach the bound');
    if(weighted) {
      // Fixed slots leave the wire unused whenever the designated owner
      // has no request. Compare on the same 16 masks x 8 slots.
      const fixed=input.slice(0,128).filter((m,r)=>m&(1<<sensors[r%8])).length;
      const granted=rx.slice(0,128).filter(Boolean).length;
      assert.deepEqual([granted,fixed],[120,64]);
      const counts=perClient.map((_,i)=>rx.slice(-64).filter(value=>value===(1<<i)).length);
      assert.deepEqual(counts,[32,16,8,8]);
      assert.deepEqual(perClient,bounds);
      return {windows,perClient,counts,granted,fixed};
    }
    return {windows,worst};
  }
  for(const [r,mask] of input.entries()) {
    let state=Number(op==='prefix-and'||op==='prefix-xnor'), word=0;
    for(let i=0;i<n;i++) {
      word|=state<<i;
      const bit=(mask>>i)&1;
      if(op==='prefix-and') state&=bit;
      else if(op==='prefix-or') state|=bit;
      else if(op==='prefix-xnor') state=Number(bit===state);
      else state^=bit;
    }
    assert.equal(rx[r],word,op+' row '+r);
  }
  return {};
}

const results=[];
function elaborate(depth,name,options=[]) {
  run(cwd,'iverilog','-g2012','-s','route_tb','-Proute_tb.DEPTH='+depth,'-o',name,...options,
    path.join(root,'src/ev_core.v'),path.join(root,'src/tt_um_easyverify.v'),
    path.join(__dirname,'route_tb.sv'));
}
function test(depth,op,fault=0) {
  const n=2**depth;
  const dir=path.join(cwd,op+'-'+n+(fault?'-fault'+fault:''));
  fs.mkdirSync(dir);
  const write=(f,lines)=>fs.writeFileSync(path.join(dir,f),lines.join('\n')+'\n');
  const weighted=op==='sensors';
  const name=weighted?'sensors.vvp':'tree'+depth+'.vvp';
  if(weighted) {
    build(dir,2,'grant',examples.sensors.needs);
    elaborate(depth,name,['-DSENSORS',path.join(dir,'priority.sv')]);
  }
  const {images}=weighted?load(dir,depth,'grant'):compile(depth,op);
  assert.equal(images.length,depth+1);
  write('images.hex',images.flatMap(image=>{
    assert(image.length>=1 && image.length<=64);
    return [image.length,...image,...Array(64-image.length).fill(0)]
      .map(word=>word.toString(16).padStart(8,'0'));
  }));
  const batches=traffic(n,op,fault);
  const input=batches.flatMap(batch=>batch.masks);
  write('traffic.txt',batches.flatMap(({timing,masks})=>
    [[masks.length,...timing].join(' '),...masks.map(m=>m.toString(16))]));
  const log=run(dir,'vvp',path.join(cwd,name),'+op='+ops.indexOf(weighted?'grant':op),'+fault='+fault);
  write('run.log',[log]);
  assert(log.includes('PASS transport '+(2*n-1)+' chips '+batches.length+' batches '+input.length+' rows'));
  const received=fs.readFileSync(path.join(dir,'rx.txt'),'utf8').trim().split(/\r?\n/).map((line,r)=>{
    const [,index,mask,result]=line.match(/^\s*(\d+) ([\da-f]+) ([\da-f]+)$/i);
    assert.equal(Number(index),r);
    assert.equal(parseInt(mask,16),input[r]);
    return parseInt(result,16);
  });
  assert.equal(received.length,input.length);
  if(fault) {
    assert(received.every((x,r)=>x===(fault===2?(1<<(r%n))^2:1)));
    const why=[null,/starved client 1 at row 3/,/collision at row 0/,/wrong owner at row 1/];
    assert.throws(()=>score(n,op,input,received),why[fault]);
    console.log('PASS rejected', [null,'stuck phase','inverted grant','one-tick late phase'][fault],why[fault].source);
    return;
  }
  const stats=score(n,op,input,received);
  const slots=weighted?8:op==='grant'?n:1;
  const cases=new Set(input.map((mask,i)=>mask*slots+i%slots)).size;
  if(n<=8 && (op!=='grant'||n<=4||full)) assert.equal(cases,(1<<n)*slots);
  results.push({op,leaves:n,batches:batches.length,rows:input.length,cases,...stats});
  console.log('PASS',op,n,'clients',input.length,'rows',cases,'distinct cases',stats);
}

test(2,'sensors');
for(const depth of full?[1,2,3,4]:[1,2,3]) {
  elaborate(depth,'tree'+depth+'.vvp');
  for(const op of ops) test(depth,op);
  if(depth===2) for(const fault of [1,2,3]) test(depth,'grant',fault);
}
fs.writeFileSync(path.join(cwd,'results.json'),JSON.stringify(results,null,2)+'\n');
const sum=f=>results.reduce((s,r)=>s+f(r),0);
console.log('PASS',sum(r=>r.batches),'bursts',sum(r=>r.rows),'rows',sum(r=>r.rows*r.leaves),'leaf RX bytes');
