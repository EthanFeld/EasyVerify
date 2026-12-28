'use strict';
// The controller knows the public loader interface and SPI mode 0. It
// receives the raw file bytes, never an instruction list or simulator.
const assert=require('node:assert/strict');

function plan(bytes,c,{limit=8}={}){
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=256&&bytes.length%4===0);
  assert(c.bits===8&&c.mode===0&&c.msbFirst===true,'dedicated SPI mode 0 only');
  const {miso,sclk,cs,mosi}=c.pins;
  assert.deepEqual([miso,sclk,cs,mosi],[0,1,2,3],'unsupported SPI mapping');
  for(const [a,b] of [[c.halfMin,c.halfMax],[c.idleMin,c.idleMax],[c.tailMin,c.tailMax]])
    assert(Number.isInteger(a)&&a>=4&&Number.isInteger(b)&&b>=a&&b<=65536);
  assert(c.idleMin>=5,'need five idle clocks for command and synchronizer');
  assert(Number.isInteger(limit)&&(limit===1||limit>=4&&limit<=256),'need one control or 4..256 valid exchanges');
  assert(Number.isInteger(c.stallLimit)&&c.stallLimit>=c.halfMax&&c.stallLimit<=65536);
  assert(Number.isInteger(c.clockHz)&&c.clockHz>0&&c.clockHz<=60000000);
  const frames=[], commands=[], stimuli=[];
  let test=0;
  const clocks=(count,host,port)=>{
    for(let i=0;i<count;i++)stimuli.push({test,host,port});
  };
  function command(op,byte){
    commands.push({start:stimuli.length,op});
    const port=(op<<5)|0x14;
    clocks(1,byte,port);
    clocks(3,byte,port|128);
    clocks(3,byte,port);
  }
  clocks(4,0,0x14);
  command(0,0);
  for(const byte of bytes)command(1,byte);
  const loaded=stimuli.length-1;

  function begin(kind,out,reply,scenario){
    const f={test:++test,kind,scenario,mosi:out,reply,firstCycle:stimuli.length,
      sampleCycles:[],releaseCycle:null};
    frames.push(f);
    command(2,reply);
    // RUN accepted at firstCycle+3. Execution starts at +4. Raw /CS
    // becomes visible to the executing core two clocks after selection.
    // Three command clocks after RUN plus two sync clocks count as idle.
    f.idle=c.idleMin+Math.min((test-1)%5,c.idleMax-c.idleMin);
    clocks(f.idle-5,reply,0x14);
    f.selectCycle=stimuli.length;
    return f;
  }
  const data=(f,i)=>0x10|(((f.mosi>>(7-i))&1)<<3);
  function completeBit(f,i,low,high){
    const port=data(f,i);
    clocks(low,f.reply,port);
    f.sampleCycles.push(stimuli.length);
    clocks(high,f.reply,port|2);
  }
  function finish(f){
    f.readCycle=stimuli.length;
    clocks(2,0,4);       // Read RX even after a fault to check the prefix.
    clocks(2,0,0x14);    // Check status again after the read.
    f.lastCycle=stimuli.length-1;
  }
  function exchange(index,recoveryOf=null){
    const pair=[[0x96,0x53],[0xff,0],[0,0xff],[0xaa,0x55],[0x55,0xaa],
      [0x81,0x7e],[0x7e,0x81],[0x25,0xd2]][index]||[index,(73*index+41)&255];
    const f=begin('exchange',pair[0],pair[1],'transfer');
    f.recoveryOf=recoveryOf;
    const span=(k,min,max)=>index===0||index>=limit?min:index===1?max:min+(k*13+index*23)%(max-min+1);
    const half=k=>span(k,c.halfMin,c.halfMax);
    for(let i=0;i<8;i++)completeBit(f,i,half(2*i),half(2*i+1));
    f.fallCycle=stimuli.length;
    clocks(span(16,c.tailMin,c.tailMax),f.reply,0x10);
    f.releaseCycle=stimuli.length;
    clocks(8,f.reply,0x14);
    finish(f);
  }
  function interrupt(kind,bit,scenario){
    const f=begin(kind,0xb5,0x96,scenario);
    f.bit=bit;
    // Prefix bits are ordinary SPI. The next edge is either suppressed or
    // coincident with premature CS release. Hold that condition past fault.
    for(let i=0;i<(bit??8);i++)completeBit(f,i,c.halfMin,c.halfMin);
    const port=bit===null?0x10:data(f,bit);
    const abort=kind==='deselect';
    if(abort||kind==='stall-high')clocks(c.halfMin,f.reply,port);
    f.faultStart=stimuli.length;
    if(abort)f.releaseCycle=f.faultStart;
    if(kind==='stall-high')f.sampleCycles.push(f.faultStart);
    if(kind==='no-deselect')f.fallCycle=f.faultStart;
    const held=abort?port|6:kind==='stall-high'?port|2:port;
    clocks(abort?8:c.stallLimit+8,f.reply,held);
    if(!abort)f.releaseCycle=stimuli.length;
    clocks(4,f.reply,0x14);
    finish(f);
    return f.test;
  }
  exchange(0);
  if(limit!==1){
    // Reuse the requested successful exchanges as recovery cases. Additional
    // recoveries use the shortest legal timing to keep the gate run compact.
    let i=1;
    const recover=(...args)=>exchange(i++,interrupt(...args));
    for(let bit=0;bit<8;bit++){
      recover('stall-low',bit,'no-rise-'+bit);
      recover('stall-high',bit,'no-fall-'+bit);
      recover('deselect',bit,'early-deselect-'+bit);
    }
    recover('no-deselect',null,'no-deselect');
    while(i<limit)exchange(i++);
  }
  return {frames,commands,stimuli,loaded};
}

function check(row,key,expected,what){
  if(row[key]!==expected)throw Error('SPI case '+row.test+' cycle '+row.cycle+
    ' '+what+' expected '+expected+' got '+row[key]);
}

// Decode the real /CS, SCLK, MOSI and MISO samples, separately from the
// planned stimulus. Include the broken rise in RX only for early deselect.
function decode(trace,f,c){
  const rises=[],falls=[];
  const abort=f.kind==='deselect';
  let incoming=0,miso=0,last=f.selectCycle;
  for(let i=f.selectCycle;i<f.releaseCycle+Number(abort);i++){
    const bus=trace[i].uio_in,prev=trace[i-1].uio_in;
    const broken=abort&&i===f.releaseCycle;
    assert.equal((bus&4)!==0,broken,'unexpected chip select at cycle '+i);
    if((bus^prev)&2){
      const span=i-last;
      assert(span>=c.halfMin&&span<=c.halfMax,'invalid SCLK half period');
      last=i;
      if(bus&2){
        assert.equal((bus^prev)&9,0,'SPI data changed at edge '+i);
        check(trace[i-1],'uio_oe',1,'MISO setup');
        incoming=incoming*2+((bus>>3)&1);
        if(!broken){
          rises.push(i);
          miso=miso*2+(bus&1);
        }
      }else falls.push(i);
    }
    // MOSI must persist from each falling edge until the next falling
    // edge. Any change at the rising edge is already checked above.
    if(i!==f.selectCycle&&!((bus^prev)&2))assert.equal((bus^prev)&8,0,'unstable MOSI at '+i);
  }
  assert.deepEqual(rises,f.sampleCycles,'unexpected SPI sampling clocks');
  const captured=rises.length+Number(abort);
  assert.equal(captured,(f.bit??8)+Number(abort||f.kind==='stall-high'),'wrong prefix length');
  assert.equal(falls.length,f.bit??8,'wrong number of falling edges');
  assert.equal(incoming,f.mosi>>(8-captured),'wrong MOSI on wire for '+f.test);
  assert.equal(miso,f.reply>>(8-rises.length),'SPI controller received wrong reply for '+f.test);
  if(f.kind==='exchange'){
    assert.equal(last,f.fallCycle,'missing last falling edge');
    const tail=f.releaseCycle-last;
    assert(tail>=c.tailMin&&tail<=c.tailMax,'invalid SPI tail');
  }else{
    assert.equal(last,f.faultStart,'interruption did not match measured edge');
    assert.equal(trace[last].uio_in&6,abort?6:f.kind==='stall-high'?2:0,'wrong stalled level');
  }
  return {miso,incoming,captured,falls,last};
}

// Deadlines refer to raw pin cycles. Two synchronization clocks elapse
// before each event reaches the executing core. The normal HALT and the
// final output release each occur one core clock after the relevant edge.
function monitorFrame(trace,f,c){
  const {selectCycle,releaseCycle,kind}=f;
  const syncIdle=selectCycle+2-(f.firstCycle+4);
  assert(syncIdle===f.idle&&syncIdle>=c.idleMin&&syncIdle<=c.idleMax,
    'idle outside synchronized execution window');
  const {miso,incoming,captured,falls,last}=decode(trace,f,c);
  const normal=kind==='exchange',terminal=normal?0x50:0x70;
  const finalFall=falls.length===8?falls[7]:null;
  const delay=kind==='deselect'?4:kind==='no-deselect'?c.stallLimit+3:
    c.stallLimit+(kind==='stall-low'&&f.bit===0?5:4);
  const stop=normal?releaseCycle+3:last+delay;
  assert(stop<f.readCycle,'recording ended before terminal status');
  if(!normal&&kind!=='deselect')assert(stop<releaseCycle,'stall held too briefly');
  const release=finalFall===null?stop:finalFall+3;
  let bit=0,faultCycle=null;
  for(let i=f.firstCycle+7;i<=f.lastCycle;i++){
    const r=trace[i],read=i===f.readCycle||i===f.readCycle+1;
    if(!read&&r.uo_out===0x70&&faultCycle===null)faultCycle=i;
    const status=read?incoming:i>=stop?terminal:0x90;
    check(r,'uo_out',status,read?'host RX':normal?'transfer status':i<stop?'premature fault':'late or absent fault');
    check(r,'uio_oe',Number(i>=selectCycle+5&&i<release),'MISO enable');
    // Check the entire driven waveform, including setup, the wait after
    // the final sample and each stalled phase before the timeout.
    if(r.uio_oe){
      if(bit<7&&bit<falls.length&&i===falls[bit]+4)bit++;
      assert.equal(r.uio_out&1,(f.reply>>(7-bit))&1,'unexpected MISO at cycle '+i);
    }
  }
  assert.equal(faultCycle,normal?null:stop,'incorrect fault cycle');
  return {...f,miso,captured,rx:trace[f.readCycle].uo_out,faultCycle,...(normal?{}:{deadline:stop})};
}

function monitor(trace,plan,contract){
  const {stimuli,frames,commands,loaded}=plan;
  assert.equal(trace.length,stimuli.length,'incomplete pin trace');
  for(const [i,r] of trace.entries()){
    const s=stimuli[i];
    check(r,'cycle',i,'clock index');
    check(r,'test',s.test,'test ID');
    check(r,'ui_in',s.host,'host byte');
    check(r,'uio_in',s.port|(r.uio_oe&r.uio_out&1),'pin input');
    assert((r.uio_oe&0xfe)===0,'drove non-MISO pin at cycle '+i);
    if(i<=loaded)check(r,'uio_oe',0,'release during load');
  }
  for(const [n,{start,op}] of commands.entries()){
    for(let k=0;k<7;k++){
      const r=trace[start+k],echo=(k>=3&&k<6)?1:0;
      assert.equal((r.uo_out>>2)&3,echo,'command echo or load error at cycle '+r.cycle);
      check(r,'uio_oe',0,'MISO during host command');
      if(k>=3&&op===2)check(r,'uo_out',0x90|(echo<<2),'RUN response');
      if(k>=3&&op===1)assert.equal(r.uo_out&3,n%4,'PUSH byte phase');
    }
  }
  check(trace[commands[0].start+6],'uo_out',0,'CLEAR');
  check(trace[loaded],'uo_out',0x10,'ready');
  return frames.map(f=>monitorFrame(trace,f,contract));
}
module.exports={plan,monitor};
