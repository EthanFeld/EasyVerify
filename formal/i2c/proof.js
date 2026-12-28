'use strict';
// Independent protocol checker for the read-400 controller. The input is
// expanded source text. No assembler, optimizer or simulator participates.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {parse}=require('../translation/reader');
const {run}=require('../../cluster/fabric/tools');
const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const decimal=bits=>bits.reduce((a,b)=>'(+ (* 2 '+a+') (ite '+b+' 1 0))','0');
const add=(...xs)=>'(+ '+xs.join(' ')+')';
const eq=(x,y)=>'(= '+x+' '+y+')';
const inv=x=>'(not '+x+')';
const bit=(n,i)=>String(!!(n&(1<<i)));

function scenarios(){
  const cases=[{name:'scl-busy',busy:2},{name:'sda-busy',busy:1}];
  for(const nack of [false,true]){
    const name=nack?'nack':'read';
    cases.push({name,nack},...seq(nack?10:19,i=>({name:name+'-timeout-'+i,nack,cut:i})));
  }
  return cases;
}

// Each accepted source shape has one step per constant-drive interval.
// A WAIT retains the previous drive until success or releases on expiry.
// Prove the time and both drive fields at *every* boundary, including
// samples, control instructions, timeout and termination. No presumption
// that the proposed WAIT hit or timeout is the outcome of the program.
function obligation(program,{name,nack=false,cut,busy=0}){
  const lines=['; '+name,'(push 1)'];
  const checks=[],vars=[],corners=[[],[]];
  function define(id,expr,type='Int'){
    lines.push('(define-fun '+id+' () '+type+' '+expr+')');
    return id;
  }
  function variable(id,min,max){
    lines.push('(declare-const '+id+' Int)','(assert (<= '+min+' '+id+'))');
    if(max!==null)lines.push('(assert (<= '+id+' '+max+'))');
    corners[0].push(eq(id,min));
    corners[1].push(eq(id,max??7000));
    vars.push(id);
    return id;
  }
  const raw=seq(15,i=>'b'+i);
  for(const b of raw)lines.push('(declare-const '+b+' Bool)');
  const address=define('address',decimal(raw.slice(0,7)));
  const data=raw.slice(7);
  const response=define('response',decimal(data));
  lines.push('(assert (and (<= 8 address) (<= address 119)))');
  corners[0].push(eq(address,8),eq(response,0));
  corners[1].push(eq(address,119),eq(response,255));
  const outgoing=raw.slice(0,7).concat('true'); // A6..A0, R
  const tx=outgoing.slice(),rx=[];
  let pc=0,time='0',fault=false,oe='0';
  const next=op=>{
    const ins=program[pc++];
    assert.equal(ins?.op,op,name+' unexpected instruction '+(pc-1));
    return ins;
  };
  const expect=(...tests)=>checks.push(...tests);
  // time is the first interval tick. SDA high means release. All upper
  // pins and all value bits must be zero for this open-drain profile.
  function step(at,length,scl,sda,sample=null){
    const a=next('step');
    const od=a.mode==='od';
    const p0=od?'false':a.mode==='msb'?tx[0]:a.mode==='lsb'?tx[7]:bit(a.v,0);
    const e0=od?inv(tx[0]):bit(a.e,0);
    oe=add(a.e&14,'(ite '+e0+' 1 0)');
    expect(eq(time,at),eq(a.ticks,length),eq(a.v&14,0),inv(p0),
      eq(oe,add(scl?0:2,'(ite '+sda+' 0 1)')));
    if(sample!==null){
      // The target holds the bit from 24 ticks after the fall to at
      // least the next fall. At issue both the wire and synchronizer
      // must be within their valid windows.
      expect('(>= '+time+' '+add(sample.fall,27)+')','(>= '+time+' '+add(sample.rise,3)+')',
        '(< '+time+' '+add(sample.rise,60)+')');
      assert(a.sample===0||a.sample===1,'expected SDA or SCL sample');
      rx.push(a.sample===0?sample.bit:'true');
    }else assert.equal(a.sample,null,'unexpected data sample');
    if(a.rot){
      if(od||a.mode==='msb')tx.push(tx.shift());
      else tx.unshift(tx.pop());
    }
    time=add(time,a.ticks);
  }
  function wait(pin,high){
    const a=next('wait');
    assert.equal(a.pin,pin,'wrong wait pin');
    assert.equal(a.high,high,'wrong wait polarity');
    return add(time,a.limit-1);
  }
  function miss(deadline){
    time=deadline;
    oe='0';
    fault=true;
  }
  function execute(){
    // A static busy line stays low through the corresponding deadline.
    // Otherwise both pins were already synchronized high at RUN.
    for(const pin of [1,0]){
      const deadline=wait(pin,1);
      if(busy&(1<<pin)){miss(deadline);return pin===1?5999:6000;}
      time=add(time,1);
    }
    step(2,100,true,'true');
    step(102,60,true,'false'); // START
    let fall='162',previous='false';
    for(let i=0;i<=(nack?9:18);++i){
      const ack=i===8,stop=i===(nack?9:18),receive=!nack&&i>=9&&i<17;
      const sda=i<8?outgoing[i]:stop?'false':'true';
      const held=i<=8||stop;
      if(held)step(fall,20,false,previous);
      step(held?add(fall,20):fall,held?70:90,false,sda);
      const release=add(fall,90);
      step(release,1,true,sda);
      // An already low SCL is stretched by the peer. Its first physical
      // rise follows controller release by s[i]. The next consuming core
      // edge is three ticks later (registered pad, meta, synced).
      const expires=i===cut;
      const stretch=variable('s'+i,expires?5998:0,expires?null:5997);
      const rise=define('rise'+i,add(release,stretch));
      const hit=add(rise,3);
      const deadline=wait(1,1);
      expect(eq(time,add(release,1)),'(>= '+time+' '+add(fall,3)+')',
        '(<= '+time+' '+hit+')');
      if(expires){
        expect('(> '+hit+' '+deadline+')');
        miss(deadline);
        return add(release,6000);
      }
      expect('(<= '+hit+' '+deadline+')');
      time=add(hit,1);
      step(add(rise,4),56,true,sda,receive?{fall,rise,bit:data[i-9]}:null);
      if(ack){
        const a=next('branch');
        assert.equal(a.pin,0,'branch must read SDA');
        expect(eq(time,add(rise,60)),'(>= '+time+' '+add(fall,27)+')');
        if(a.high===Number(nack))pc=a.target;
        time=add(time,1);
      }
      if(stop){
        const stopTime=add(rise,60);
        step(stopTime,100,true,'true');
        if(nack)miss(wait(1,0)); // idle SCL never falls, deliberate fault
        else next('halt');
        return add(stopTime,100);
      }
      previous=sda;
      fall=define('fall'+(i+1),add(rise,ack?61:60));
    }
    throw Error('missing STOP');
  }
  const expectedEnd=execute();
  const captured=busy||nack?0:cut===undefined?8:Math.max(0,Math.min(8,cut-9));
  define('actualRX',decimal(rx));
  define('expectedRX',decimal(data.slice(0,captured)));
  define('actualEnd',time);
  define('expectedEnd',expectedEnd);
  define('driveAndTiming','(and true '+checks.join(' ')+')','Bool');
  define('status',String(fault===Boolean(busy||nack||cut!==undefined)),'Bool');
  // Normal HALT preserves the last drive. Fault clears it immediately.
  define('finalOE',oe);
  for(const corner of corners)
    lines.push('(push 1)','(assert (and '+corner.join(' ')+'))','(check-sat)','(pop 1)');
  lines.push('(assert (not (and driveAndTiming status (= finalOE 0) (= actualEnd expectedEnd) '+
    '(= actualRX expectedRX) (= '+rx.length+' '+captured+'))))','(check-sat)');
  return {name,lines,vars:['address','response',...vars,'actualRX','expectedRX',
    'actualEnd','expectedEnd','finalOE','driveAndTiming','status']};
}

function prove(dir,source,cases=scenarios()){
  const program=parse(source);
  const prefix=['(set-logic QF_LIA)','(set-option :produce-models true)'];
  const queries=cases.map(c=>obligation(program,c));
  const solve=(file,lines)=>{
    fs.writeFileSync(path.join(dir,file+'.smt2'),lines.join('\n')+'\n');
    const out=run(dir,'z3','-smt2',file+'.smt2');
    fs.writeFileSync(path.join(dir,file+'.answers'),out);
    return out;
  };
  const out=solve('i2c',[...prefix,...queries.flatMap(q=>q.lines.concat('(pop 1)'))]);
  const answers=out.trim().split(/\s+/);
  assert.equal(answers.length,queries.length*3,'missing I2C solver answers');
  for(const [i,q] of queries.entries()){
    assert.deepEqual(answers.slice(i*3,i*3+2),['sat','sat'],'vacuous assumptions: '+q.name);
    if(answers[i*3+2]==='sat'){
      const model=solve('counterexample',[...prefix,...q.lines,'(get-value ('+q.vars.join(' ')+'))','(pop 1)']);
      const e=Error('I2C contract violation in '+q.name);
      e.counterexample=Object.fromEntries(Array.from(model.matchAll(/\((\w+) (true|false|\d+)\)/g),
        ([,id,v])=>[id,/^\d+$/.test(v)?Number(v):v==='true']));
      assert(q.vars.every(k=>Object.hasOwn(e.counterexample,k)),'incomplete witness');
      throw e;
    }
    assert.equal(answers[i*3+2],'unsat','indeterminate result for '+q.name);
  }
  return {instructions:program.length,scenarios:queries.map(q=>q.name),witnesses:queries.length*2};
}
module.exports={scenarios,prove};
