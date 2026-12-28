'use strict';
// Contract at the synchronized listener outputs: 40-clock slots, the
// first 16 VALID (SYNC and PID), isolated invalid slots for stuffing,
// and two consecutive invalid slots at end. The format bit is trusted.
// This checks the controllers, not recovery of the slots from D+/D-.
const assert=require('node:assert/strict');
const {compact}=require('../../ev');
const {simulate}=require('../../lib/sim');
const {fold,judge}=require('./receive');

// Calculate the expected residue by MSB-first division. Take a zero
// pre-check register and feed its complemented bits. Reverse the final
// register to compare with the Q0-first order on the wire.
function residue(width){
  const polynomial=width===5?0x05:0x8005,mask=(1<<width)-1;
  let r=0,answer=0;
  for(let n=0;n<width;n++){
    const carry=1^(r>>>(width-1));
    r=((r<<1)&mask)^(carry?polynomial:0);
  }
  for(let n=0;n<width;n++)answer=2*answer+((r>>>n)&1);
  return answer;
}

// Inductive boundary: +10 inside a slot, P3 low for >=3 clocks, no
// loop counter live. PC=3 after VALID or PC=17 after one hole. Execute
// the actual literal STEPs and branches up to the next such boundary.
function slot(words,afterHole,valid,data,q){
  const command=[],reads=[];
  let pc=afterHole?17:3,t=0,level=0;
  while(t<40){
    const w=words[pc++];
    if(w>>>30===2){
      const pin=w>>>28&3;
      reads.push([t,pin]);
      if([data,valid,q,command[t-3]??0][pin]===(w>>>27&1))pc=w&63;
      command.push(level);
      t++;
    }else{
      assert.equal(w&~0x200001ff,0x02000000,'expected literal P3 STEP');
      level=w>>>29&1;
      for(let j=0;j<=(w&511);j++){command.push(level);t++;}
    }
    if(afterHole&&!valid){
      assert(t===1&&pc===18&&level===0,'second hole must enter drain');
      return;
    }
  }
  assert.equal(t,40);
  assert.equal(pc,valid?3:17);
  const expected=[[0,1]];
  if(valid){
    expected.push([2,0],[3,2]);
    if(data===q)expected.push([4,1]);
    expected.push([39,3]);
  }
  assert.deepEqual(reads,expected);
  for(let i=0;i<40;i++)
    assert.equal(command[i],Number(valid&&i>0&&i<=(data===q?6:15)),'feedback pulse');
  // P3 rises at slot +11, Q0 read at +13. By slice-test.js the old Q0
  // can change only +24..26 after synchronized command. With 3 clocks
  // each way the previous update is visible by +3, the next no sooner
  // than +41. Judge reads at +15, also strictly inside this window.
}

function controllers(f,j){
  assert.equal(f.length,23);
  assert.equal(j.length,38);
  // WAIT P1 then 649 clocks, reaching PC=3 at +650 (16*40+10).
  assert.deepEqual(f.slice(0,3),[0x580007ff,0x020001f3,0x02000094]);
  for(let x=0;x<16;x++)slot(f,x>>>3,x>>>2&1,x>>>1&1,x&1);
  // Both format paths use the same two-state hole detector. A 39-tick
  // STEP and a one-tick P1 branch advance exactly one slot. Either
  // matching branch returns to the first state. No command is consulted
  // until one clock into the second hole, when the judge waits on P3.
  assert.deepEqual(j.slice(0,2),[0x00580003,0x88000015]); // TX[0] read back at +4
  for(const base of [2,21]){
    const back=0x98000000+base+2;
    assert.deepEqual(j.slice(base,base+7),
      [0x00400000,0x580007ff,0x00400026,back,0x00400026,back,0x7800007f]);
  }
  // Drain is input independent. Everything in the judge tail is a
  // literal STEP, single-tick Q0 test or HALT. The packed repeat fields
  // are executed by the stock ISA interpreter below.
  assert.equal(f.at(-1),0xc0000000);
  for(const [i,w] of f.slice(18,-1).entries()){
    assert.equal(w&~0x2200ffff,0);
    assert((w>>>13&7)<=i,'drain loop escaped');
  }
  for(const tail of [j.slice(9,21),j.slice(28)]){
    for(const [i,w] of tail.entries()){
      if(w>>>30===0){
        assert.equal(w&~0x0440ffff,0);
        assert((w>>>13&7)<=i,'comparison loop escaped');
      }else assert([0x60000000,0x68000000,0xc0000000].includes(w));
    }
  }
}

// Replay whole packed images, including the compressed 16-fold drain.
// Use arbitrary DATA and Q0 combinations before the residue comparison.
function witness(f,width,stuff){
  const start=24,slots=Array(16).fill(2);
  for(let i=0;i<16;i++){
    slots.push(2|(i&1)|((i&2)<<1));
    if(stuff&&(i===5||i===15))slots.push(0);
  }
  // The final hole may itself be a stuff cell. Counting starts at the
  // first absent VALID after the last protected bit in either case.
  const holes=start+40*(slots.length-Number(stuff));
  const drain=holes+40+11,stop=drain+16*40;
  const pins=t=>slots[Math.floor((t-start)/40)]??0;
  function command(t){
    if(t>=stop)return Number(t<stop+28);
    if(t>=drain)return Number((t-drain)%40<6);
    const x=pins(t),phase=(t-start)%40;
    const short=(x&1)===(x>>>2);
    return Number(t>=start+640&&(x&2)&&phase>=11&&phase<11+(short?6:15));
  }
  const r=simulate(f,0,t=>pins(t)|(command(t-3)<<3),stop+31);
  assert(!r.fault);
  assert.equal(r.cycles,stop+30,'drain length');
  const input=new Uint8Array(r.cycles);
  for(let t=0;t<r.cycles;t++){
    assert.equal(r.value[t],command(t)<<3,'fold output');
    assert.equal(r.oe[t],t>start&&t<stop+28?8:0);
    const mode=Number(width===5&&t>=3&&t<8); // +3 pad loopback
    input[t]=mode|(pins(t)&2)|(r.value[t-3]??0);
  }
  assert.equal(input[drain+3],8);
  return {input,read:drain+4,mode:Number(width===5)};
}

function decide(j,width,{input,read,mode},value,expected){
  // The previous slice result is visible 30..32 clocks after each
  // physical pulse. Alternate the extremes. No Q0 is inspected until
  // one clock after the first synchronized drain command.
  const change=26+2*(value&1);
  const r=simulate(j,Number(width===5),t=>{
    const bit=Math.floor((t-read+40-change)/40);
    return input[t]|((bit>=0?(value>>>bit)&1:0)<<2);
  },read+40*width);
  const diff=value^expected,match=diff===0;
  const bit=match?width-1:31-Math.clz32(diff&-diff);
  const end=read+bit*40+1;
  assert.equal(r.fault,!match,'wrong residue decision');
  assert.equal(r.cycles,end+(match?34:0),'comparison timing');
  // TX mode can drive P0 for five clocks at launch. Thereafter success
  // is a single 32-clock pulse. Every other residue must fail at the
  // first differing bit, without even a one-clock pulse.
  for(let t=0;t<5;t++)assert.equal(r.value[t],mode);
  assert.equal(r.value.indexOf(1,5),match?end:-1,'spurious or missing result');
  if(match)for(let t=end;t<end+32;t++)assert.equal(r.value[t],1);
  const release=match?end+32:end-1;
  assert.equal(r.oe.indexOf(0),release);
  for(let t=release;t<r.cycles;t++)assert.equal(r.value[t]|r.oe[t],0);
}

// The first hole leaves both judge paths at a 39-clock STEP that sets
// the two pad latches. The repeat counter is clear and no subsequent
// instruction uses TX. With P1 low for the second hole the remaining
// absolute branch falls through. All loops below it are relative.
function suffix({input,read}){
  const tail=input.subarray(read-54); // first hole +1
  assert.equal(tail[39]&2,0);
  return {input:tail,read:54,mode:0};
}

function timeout(words,tx,read,end){
  const r=simulate(words,tx,read,end);
  assert(r.fault&&r.cycles===end&&!r.oe.at(-1)&&!r.value.at(-1));
  assert.equal(r.value.indexOf(1,5),-1);
}

const f=compact(fold()).words,j=compact(judge()).words;
const full=process.argv.includes('--full');
controllers(f,j);
timeout(f,0,()=>0,2048);
for(const width of [5,16]){
  const mode=Number(width===5),expected=residue(width);
  const launch=t=>Number(mode&&t>=3&&t<8);
  timeout(j,mode,launch,6+2048);
  timeout(j,mode,t=>launch(t)|(t>=24&&t<64?2:0),24+80+1+128);
  const traces=[witness(f,width,false),witness(f,width,true)];
  for(const trace of traces){
    decide(j,width,trace,expected,expected);
    for(let bit=0;bit<width;bit++)decide(j,width,trace,expected^(1<<bit),expected);
  }
  const program=full?j:mode?j.slice(25):j.slice(6,21);
  const inputs=full?traces:traces.map(suffix);
  for(let x=0;x<1<<width;x++)decide(program,width,inputs[x&1],x,expected);
  console.log('PASS packed CRC'+width+' judge:',1<<width,'residues from',full?'launch':'first hole',
    'only 0x'+expected.toString(16),'accepted');
}
const bad=f.slice();
bad[19]-=512; // one fewer iteration of the packed drain loop
assert.throws(()=>witness(bad,16,true),/drain length/);
console.log('PASS fold slot transitions, drain, STOP, timeouts and rejected short drain');
