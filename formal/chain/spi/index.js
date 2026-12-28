'use strict';
// Independent SPI wire semantics and a symbolic execution of plain .ev
// source. No assembler, optimizer, binary decoder or simulator is run here.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {parse}=require('../../translation/reader');
const {run}=require('../../../cluster/fabric/tools');

function validate(c){
  assert.equal(c.mode,0,'only SPI mode 0 is implemented');
  assert.equal(c.bits,8,'only eight-bit exchanges are implemented');
  assert.equal(c.msbFirst,true,'expected MSB-first transfer');
  assert.deepEqual(c.pins,{miso:0,sclk:1,cs:2,mosi:3},'SPI pin map is fixed');
  for(const k of ['idleMin','idleMax','halfMin','halfMax','tailMin','tailMax','stallLimit','clockHz'])
    assert(Number.isSafeInteger(c[k])&&c[k]>0,'invalid contract field '+k);
  // Keep the WAIT issue clock in the preceding interval even at the
  // shortest legal timing. A hit on the last allowed clock takes priority.
  assert(c.idleMin>=2&&c.idleMin<=c.idleMax&&c.idleMax<=65536,'empty or unsupported select window');
  assert(c.halfMin>=5&&c.halfMin<=c.halfMax,'empty or unsupported half period');
  assert(c.tailMin>=3&&c.tailMin<=c.tailMax,'empty or unsupported deselect window');
  assert(c.stallLimit<=65536&&c.halfMax<=c.stallLimit+2&&c.tailMax<=c.stallLimit+1,
    'legal timing conflicts with stall deadline');
}

const seq=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
const bit=(v,i)=>String(!!(v&(1<<i)));
const decimal=bs=>bs.reduceRight((acc,b,i)=>'(+ '+acc+' (ite '+b+' '+(1<<(7-i))+' 0))','0');
const plus=(t,d)=>d?{min:t.min+d,expr:'(+ '+t.expr+' '+d+')'}:t;
const zero={min:0,expr:'0'};
const neq=(a,b)=>'(distinct '+a+' '+b+')';
// One integer for the externally observable P0 state. Input-only pins
// P1..3 are never allowed an output enable.
const level=(enable,data)=>'(ite '+enable+' (ite '+data+' 2 1) 0)';
const atTick=events=>events.reduce((prev,[t,v])=>'(ite (>= tick '+t.expr+') '+v+' '+prev+')','0');

function environment(c){
  const tx=seq(8,i=>'tx'+i),mosi=seq(8,i=>'mosi'+i);
  const intervals=[['idle',c.idleMin,c.idleMax],
    ...seq(16,i=>[(i%2?'high':'low')+(i>>1),c.halfMin,c.halfMax]),
    ['tail',c.tailMin,c.tailMax]];
  const lines=['(set-logic QF_LIA)','(set-option :produce-models true)',
    '(declare-const tick Int)','(assert (>= tick 0))'];
  for(const k of [...tx,...mosi])lines.push('(declare-const '+k+' Bool)');
  for(const [id,min,max] of intervals)
    lines.push('(declare-const '+id+' Int)','(assert (and (<= '+min+' '+id+') (<= '+id+' '+max+')))');
  const epochs=[];
  let start=zero;
  for(let k=0;k<=intervals.length;k++){
    const selected=k>0&&k<intervals.length;
    const index=k>=1&&k<=16?(k-1)>>1:null;
    epochs.push({start,cs:!selected,sclk:index!==null&&k%2===0,index});
    if(k<intervals.length){
      const next='t'+(k+1);
      lines.push('(define-fun '+next+' () Int (+ '+start.expr+' '+intervals[k][0]+'))');
      start={expr:next,min:start.min+intervals[k][1]};
    }
  }
  // The contract allows two arbitrary bytes and independent low/high
  // lengths for each bit. Each witness fixes one real point at a corner.
  function witness(hi){
    const fixed=intervals.map(([id,a,b])=>'(= '+id+' '+(hi?b:a)+')');
    fixed.push('(= '+decimal(tx)+' '+(hi?165:90)+')','(= '+decimal(mosi)+' '+(hi?60:195)+')');
    return ['(push 1)','(assert (and '+fixed.join(' ')+'))','(check-sat)','(pop 1)'];
  }
  return {lines,tx,mosi,epochs,witness,intervals};
}

// This reference depends only on the wire contract. An edge that never
// arrives extends the last observed epoch indefinitely. Times refer to
// post-edge values at a clock of the synchronized-pin interface.
function reference(c,env,stop,early){
  const epochs=env.epochs.slice(0,stop+1);
  const fault=stop!==18;
  // On a premature deselection, SCLK and CS_n rise together. Preserve
  // the bit index so MOSI remains the interrupted bit during this high.
  // Other scenarios share the original epochs, so replace only the copy.
  if(early){
    assert(epochs.at(-1).sclk&&fault);
    epochs[stop]={...epochs[stop],cs:true};
  }
  const last=epochs.at(-1);
  const terminal=plus(last.start,early?2:fault?
    c.stallLimit+(stop===1?3:stop===17?1:2):1);
  const captured=Math.min(stop>>1,8);
  const incoming=Array(8-captured).fill('false').concat(env.mosi.slice(0,captured));
  const events=[];
  for(let k=1;k<=Math.min(15,stop);k+=2)
    events.push([plus(epochs[k].start,k===1?3:2),level('true',env.tx[(k-1)>>1])]);
  // After bit seven, deassert OE even while waiting for deselection.
  events.push([stop>=17?plus(epochs[17].start,1):terminal,'0']);
  const name=early?'early-deselect-'+last.index:!fault?'transfer':stop===17?'no-deselect':
    (stop%2?'no-rise-':'no-fall-')+((stop-1)>>1);
  return {name,epochs,terminal,fault,captured,incoming,events};
}

// Choose the earliest-width schedule only to propose a phase for each
// instruction. Every phase choice and WAIT outcome is subsequently a proof
// obligation, never an assumption. An uncovered schedule fails closed.
function execute(program,env,ref){
  let t=zero,pc=0,fault=false,tx=env.tx.slice(),rx=Array(8).fill('false');
  const guards=[],events=[],samples=[],fresh=[];
  const epochs=ref.epochs;
  for(let count=0;;count++){
    assert(count<4096&&program[pc],'unsupported nonterminating source path');
    const a=program[pc++];
    const pos=epochs.findLastIndex(epoch=>epoch.start.min<=t.min);
    const phase=epochs[pos];
    guards.push('(<= '+phase.start.expr+' '+t.expr+')');
    if(pos+1<epochs.length)guards.push('(< '+t.expr+' '+epochs[pos+1].start.expr+')');
    if(a.op==='halt')break;
    if(a.op==='step'){
      const od=a.mode==='od',left=od||a.mode==='msb';
      const drive=od?'false':a.mode==='msb'?tx[0]:a.mode==='lsb'?tx[7]:bit(a.v,0);
      const enable=od?'(not '+tx[0]+')':bit(a.e,0);
      events.push([t,(a.e&14)?'3':level(enable,drive)]);
      if(a.sample!==null){
        let v;
        if(a.sample===1)v=String(phase.sclk);
        else if(a.sample===2)v=String(phase.cs);
        else if(a.sample===3&&phase.index!==null)v=env.mosi[phase.index];
        else{
          // An unconstrained read outside the guaranteed input window.
          v='free'+fresh.length;
          fresh.push('(declare-const '+v+' Bool)');
        }
        samples.push(t);
        rx=rx.slice(1).concat(v);
      }
      if(a.rot){
        if(left)tx.push(tx.shift());
        else tx.unshift(tx.pop());
      }
      t=plus(t,a.ticks);
      continue;
    }
    assert(a.pin===1||a.pin===2,'only SCLK and CS waits/branches are supported');
    const matches=x=>(a.pin===1?x.sclk:x.cs)===!!a.high;
    if(a.op==='branch'){
      if(matches(phase))pc=a.target;
      t=plus(t,1);
      continue;
    }
    assert.equal(a.op,'wait');
    const hit=matches(phase)?t:epochs.slice(pos+1).find(matches)?.start;
    const expiry=plus(t,a.limit-1);
    if(!hit||hit.min>expiry.min){
      if(hit)guards.push('(> '+hit.expr+' '+expiry.expr+')');
      t=expiry;
      fault=true;
      events.push([t,'0']);
      break;
    }
    guards.push('(<= '+hit.expr+' '+expiry.expr+')');
    t=plus(hit,1);
  }
  return {fresh,guards,events,samples,rx,terminal:t,fault};
}

function query(program,env,c,stop,early=false){
  const ref=reference(c,env,stop,early),src=execute(program,env,ref);
  const sampleChecks=[String(src.samples.length===ref.captured)];
  for(const [i,t] of src.samples.slice(0,ref.captured).entries()){
    sampleChecks.push('(<= '+ref.epochs[2*i+2].start.expr+' '+t.expr+')');
    if(ref.epochs[2*i+3])sampleChecks.push('(< '+t.expr+' '+ref.epochs[2*i+3].start.expr+')');
    if(early&&i===ref.captured-1)
      sampleChecks.push('(= '+t.expr+' '+plus(ref.epochs[stop].start,1).expr+')');
  }
  const values={tx:decimal(env.tx),mosi:decimal(env.mosi),
    expectedRx:decimal(ref.incoming),actualRx:decimal(src.rx),
    expectedPad:atTick(ref.events),actualPad:atTick(src.events),
    expectedStop:ref.terminal.expr,actualStop:src.terminal.expr};
  const names=[...Object.keys(values),'tick',...env.intervals.map(x=>x[0])];
  const lines=['; '+ref.name,'(push 1)',...src.fresh,
    ...Object.entries(values).map(([k,v])=>'(define-fun '+k+' () Int '+v+')'),
    '(define-fun scheduleOK () Bool (and '+src.guards.join(' ')+'))',
    '(define-fun samplesOK () Bool (and '+sampleChecks.join(' ')+'))',
    '(define-fun statusOK () Bool '+String(ref.fault===src.fault)+')',
    ...env.witness(false),...env.witness(true),
    '(assert (or (not scheduleOK) (not samplesOK) (not statusOK) '+
      neq('actualStop','expectedStop')+' '+neq('actualRx','expectedRx')+' '+
      neq('actualPad','expectedPad')+'))','(check-sat)'];
  names.push('scheduleOK','samplesOK','statusOK');
  return {name:ref.name,lines,names};
}

function prove(dir,source,contract){
  validate(contract);
  const program=parse(source),env=environment(contract);
  const stalls=seq(17,i=>query(program,env,contract,i+1));
  const early=seq(8,i=>query(program,env,contract,2*i+2,true));
  const cases=[query(program,env,contract,18),...stalls,...early];
  const write=(name,content)=>fs.writeFileSync(path.join(dir,name),content);
  const smt=[...env.lines,...cases.flatMap(q=>q.lines.concat('(pop 1)'))].join('\n')+'\n';
  write('spi.smt2',smt);
  const result=run(dir,'z3','-smt2','spi.smt2');
  write('spi.answers',result);
  const answers=result.trim().split(/\s+/);
  assert.equal(answers.length,3*cases.length,'incomplete SPI solver response');
  for(const [i,q] of cases.entries()){
    assert.deepEqual(answers.slice(3*i,3*i+2),['sat','sat'],'vacuous SPI input assumptions');
    if(answers[3*i+2]==='sat'){
      const script=[...env.lines,...q.lines,'(get-value ('+q.names.join(' ')+'))','(pop 1)'].join('\n')+'\n';
      write('spi-counterexample.smt2',script);
      const model=run(dir,'z3','-smt2','spi-counterexample.smt2');
      write('spi-counterexample.txt',model);
      const info={scenario:q.name};
      for(const [,n,v] of model.matchAll(/\((\w+) (true|false|\d+)\)/g))
        info[n]=/^\d+$/.test(v)?Number(v):v==='true';
      assert(q.names.every(k=>Object.hasOwn(info,k)),'incomplete SPI counterexample');
      const msg=!info.scheduleOK?'schedule not certified':!info.statusOK?'termination status':
        info.actualStop!==info.expectedStop?'termination time':!info.samplesOK?'sample window':
        info.expectedRx!==info.actualRx?'received byte':'MISO waveform';
      const err=Error('SPI contract failed ('+msg+') for '+q.name+
        ', TX '+info.tx+', MOSI '+info.mosi+', expected RX '+info.expectedRx+', actual RX '+info.actualRx);
      err.counterexample=info;
      throw err;
    }
    assert.equal(answers[3*i+2],'unsat','indeterminate SPI proof for '+q.name);
  }
  return {scenarios:cases.length,scenarioNames:cases.map(q=>q.name),
    stalls:stalls.length,earlyDeselect:early.length,witnesses:2*cases.length,
    queries:cases.length,bytePairs:65536,sourceInstructions:program.length};
}
module.exports={validate,prove};
