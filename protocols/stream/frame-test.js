'use strict';
// Compositional check of the packed framer. One descriptor consumes
// 1..17 requests. Merge executions only at the *same* request boundary
// (PC, TX rotation, wait age and both pad latches). Q0 and the presence
// of a stuff cell are independent choices at every subsequent request.
const assert=require('node:assert/strict');
const {compact}=require('../../ev');
const {simulate}=require('../../lib/sim');
const {images,rows}=require('.');
const RISE=0x580001ff, FALL=0x5000007f; // P1, 512 and 128 clocks
const bits=(n,len)=>Array.from({length:len},(_,i)=>(n>>>i)&1);

function descriptors(){
  const table=new Map();
  for(let pair=0;pair<4;pair++)table.set(2+4*pair,{kind:'prefix',data:bits(pair,2)});
  for(let len=1;len<=3;len++)for(let value=0;value<1<<len;value++){
    const data=bits(value,len);
    const tx=data.reduceRight((rest,b)=>4*rest+1+2*b,0);
    table.set(tx,{kind:'field',data});
  }
  for(const width of [5,16])table.set(width===5?16:4,{kind:'suffix',data:Array(width).fill(null)});
  assert.equal(table.size,20);
  return table;
}

// Verify the host/firmware boundary independently of the transition
// check. Exhaust IN and put each byte value in each legal DATA0 slot.
function host(table){
  const seen=new Set();
  function check(packet,body){
    const token=packet.kind==='IN',tx=rows(packet);
    assert.equal(tx.length,9+Math.ceil(body.length/3));
    const decoded=tx.map((v,i)=>{
      seen.add(v);
      const row=table.get(v);
      assert.equal(row.kind,i<8?'prefix':i===tx.length-1?'suffix':'field');
      return row.data;
    });
    assert.equal(decoded.pop().length,token?5:16);
    assert.deepEqual(decoded.flat(),[...bits(128,8),...bits(token?0x69:0xc3,8),...body]);
  }
  for(let n=0;n<2048;n++)check({kind:'IN',address:n%128,endpoint:n>>>7},bits(n,11));
  check({kind:'DATA0',payload:[]},[]);
  for(let len=1;len<=8;len++)for(let i=0;i<len;i++)for(let b=0;b<256;b++){
    const payload=Array(len).fill(255);
    payload[i]=b;
    check({kind:'DATA0',payload},payload.flatMap(x=>bits(x,8)));
  }
  assert.equal(seen.size,table.size);
  for(const bad of [null,{}, {kind:'ACK'}, {kind:'IN',address:128,endpoint:0},
    {kind:'IN',address:0,endpoint:16}, {kind:'IN',address:-1,endpoint:1}])
    assert.throws(()=>rows(bad),/expected IN or DATA0|bad IN/);
  for(const payload of [undefined,Array(9).fill(0),Array(2),[-1],[256],[1.5],['0']])
    assert.throws(()=>rows({kind:'DATA0',payload}),/expected 0\.\.8 DATA0 bytes/);
}

// Replay each witness from launch with the stock packed interpreter. At
// each reachable WAIT also remove the requested edge for the full timeout.
function replay(words,tx,trace,wait){
  const end=trace.length+(wait?(wait&65535)+1:0);
  const r=simulate(words,tx,t=>trace[t]?.pins??(wait===RISE?0:2),end);
  assert.equal(r.cycles,end);
  assert.equal(r.fault,Boolean(wait));
  if(wait)assert(!r.value.at(-1)&&!r.oe.at(-1),'WAIT timeout left a pad driven');
  // The stock interpreter launches with released pads. A chained row can
  // hold previous DATA on its first WAIT. The first STEP overwrites both.
  for(let t=1;t<trace.length;t++){
    assert.equal(r.value[t],trace[t].v);
    assert.equal(r.oe[t],trace[t].oe);
  }
  return r.txFinal;
}

function request(words,tx,row,i,start,q,gap){
  const {kind,data}=row;
  const prefix=kind==='prefix',field=kind==='field',stop=i===data.length;
  const suffix=!prefix&&!field&&!stop;
  const bit=suffix?1-q:data[i];
  const pulse=field?5:9;
  const width=prefix?0:stop?28:suffix?6:(bit^q)?15:bit?5:6;
  const pairB=suffix&&(data.length-i)%2===1;
  const last=stop||(!suffix&&i===data.length-1);
  const halt=stop?38:!last?-1:prefix?21:25;
  let {pc,shift,age,v,oe}=start;
  const trace=start.trace.slice(),out=[],reads=[],crc=[],falls=[];
  assert.equal(words[pc],RISE);
  assert(age>=0&&age<512);
  let retired=false;
  for(let t=0;t<gap;t++){
    const w=words[pc];
    assert.notEqual(w,undefined);
    const req=Number(t<19);
    // Only three clocks after a STEP is the value visible on P0.
    // At t<3 the loopback value is irrelevant (no P0 reads allowed).
    const pins=(out[t-3]??0)|(req<<1)|(q<<2);
    if(retired)assert.equal(w,RISE,'next TX must remain opaque until next request');
    switch(w>>>30){
      case 0:{
        const mode=w>>>20&3;
        assert(!(w&0x7fe00)&&mode!==3,'unsupported sample, loop or open drain');
        if(!age){
          v=w>>>26&15;oe=w>>>22&15;
          if(mode)v=(v&14)|(mode===1?shift&1:shift>>>7);
          if(w&0x80000)shift=mode===2?((shift*2)&255)+(shift>>>7):(shift>>>1)+128*(shift&1);
        }
        if(++age===(w&511)+1){age=0;pc++;}
        break;
      }
      case 1:
        assert(w===RISE||w===FALL);
        if(!retired&&(!age||!trace.length))replay(words,tx,trace,w);
        if(req===(w>>>27&1)){
          if(w===RISE)assert.equal(t,0,'double request');
          else falls.push(t);
          pc++;age=0;
        }else assert(++age<=(w&65535),'unexpected wait timeout');
        break;
      case 2:{
        const pin=w>>>28&3;
        assert(pin!==3 && !age);
        if(pin===0)reads.push(t);
        if(pin===2){
          crc.push(t);
          // slice-test.js guarantees Q changes only at command +24..26.
          // Even the latest preceding pulse (+9), with the shortest
          // inter-request gap and 3 clocks in each direction, has settled.
          assert(t>=9+26+6-40 && t<pulse+24+6,'unsafe Q0 read');
        }
        pc=((pins>>>pin&1)===(w>>>27&1))?w&63:pc+1;
        break;
      }
      case 3:{
        assert.equal(t,halt,'unexpected row retirement');
        assert.equal(replay(words,tx,[...trace,{pins,v,oe}]),shift);
        // Chaining updates TX and PC only. The next WAIT ignores TX.
        retired=true;pc=age=0;shift=null;
        break;
      }
    }
    trace.push({pins,v,oe});
    assert.equal(oe,!t?start.oe:stop&&t>=37?0:9,'pad ownership');
    assert.equal(v&~1,t>=pulse&&t<pulse+width?8:0,'command width or alignment');
    out.push(v&1);
    // Serializer physical reads +18 and +39, minus both synchronizers.
    if(t===12)assert.equal(v&1,Number(!stop),'VALID');
    if(t>=33&&!stop)assert.equal(v&1,bit,'DATA hold');
    if(stop&&retired)break;
  }
  assert.equal(retired,last);
  assert.deepEqual(falls,stop?[]:[19]);
  assert.deepEqual(reads,field||suffix&&!i?[4,8,23]:prefix&&!i?[4,8]:pairB?[23]:[],'P0 readback');
  assert.deepEqual(crc,field?[9]:suffix?[!i||pairB?24:20]:[],'Q0 timing');
  if(stop){assert.equal(v|oe,0);return;}
  assert.equal(words[pc],RISE);
  assert(age>0&&age<gap);
  if(last)assert(pc===0&&shift===null);
  return {pc,shift,age,v,oe,trace};
}

function prove(words,table){
  assert.equal(words.length,62);
  let count=0;
  for(const [tx,row] of table){
    // Launch, or a chained descriptor holding either DATA level. On a
    // matching request all legal WAIT ages have the same successor, even
    // 511, the final possible sample. Each row ends back in this set or
    // with STOP. The trace is a witness only, never part of the state.
    let states=[[0,0],[9,0],[9,1]].map(([oe,v])=>({pc:0,shift:tx,age:511,v,oe,trace:[]}));
    const n=row.data.length+Number(row.kind==='suffix');
    for(let i=0;i<n;i++){
      const next=new Map();
      assert(states.length>0);
      for(const s of states)for(const q of [0,1])for(const gap of [40,80]){
        const r=request(words,tx,row,i,s,q,gap);
        count++;
        if(r)next.set([r.pc,r.shift,r.age,r.v,r.oe].join(','),r);
      }
      states=[...next.values()];
    }
  }
  return count;
}

if(require.main===module){
  const table=descriptors(),{words}=compact(images().frame);
  host(table);
  const count=prove(words,table);
  console.log('PASS packed framer:',table.size,'descriptors,',count,'request transitions, 40/80 clocks, STOP and timeout');
  const mutant=words.slice();
  mutant[51]^=1<<27; // invert Q0 test on the data-one path
  assert.throws(()=>prove(mutant,table),/command width or alignment/);
  console.log('PASS rejected inverted feedback');
}
