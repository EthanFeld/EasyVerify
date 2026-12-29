'use strict';
// Protocol proof over the independently parsed source. The translation
// proof binds that source to the exact compressed binary tested on RTL.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {parse}=require('../../formal/translation/reader');
const {run}=require('../../cluster/fabric/tools');
function guard(source,n){
  assert(Number.isInteger(n)&&n>0&&n<204);
  const spot='step 40 0 0\nwait 0 0 164';
  assert.equal(source.split(spot).length,2);
  return source.replace(spot,'step '+n+' 0 0\nwait 0 0 '+(204-n));
}
const witness={name:'formal-earliest-overlong',address:37,data:150,
  gaps:[190,200,200,200,200,200,200,200],widths:[146,40,40,120,40,120,120,40]};

// Each implication is checked in a nonempty domain, then challenged by
// searching for a counterexample. A failed structural check is never SAT.
const add=(...xs)=>'(+ '+xs.join(' ')+')';
const eq=(a,b)=>'(= '+a+' '+b+')';
const range=(x,l,h)=>'(<= '+l+' '+x+' '+h+')';
const ite=(a,b,c)=>'(ite '+a+' '+b+' '+c+')';
const bit=(n,i)=>String(!!(n&(1<<i)));
function suite(){
  const text=['(set-logic QF_LIA)'],names=[],expected=[];
  function check(name,vars,assume,goals,violation=false){
    names.push(name);
    text.push('; '+name,'(push 1)',...Object.entries(vars).map(([k,type])=>'(declare-const '+k+' '+type+')'),
      ...assume.map(a=>'(assert '+a+')'),'(check-sat)',
      '(assert (not (and '+goals.join(' ')+')))','(check-sat)','(pop 1)');
    expected.push('sat',violation?'sat':'unsat');
  }
  function solve(dir){
    fs.writeFileSync(path.join(dir,'protocol.smt2'),text.join('\n')+'\n');
    const answers=run(dir,'z3','-smt2','protocol.smt2').trim().split(/\s+/);
    assert.equal(answers.length,expected.length);
    answers.forEach((value,i)=>assert.equal(value,expected[i],names[i>>1]));
    fs.writeFileSync(path.join(dir,'protocol.log'),names.map((n,i)=>
      [n,answers[2*i],answers[2*i+1]].join(' ')).join('\n')+'\n');
    return {theorems:expected.filter(x=>x==='unsat').length,controls:names.length-expected.filter(x=>x==='unsat').length};
  }
  return {check,solve};
}

// Check an arbitrary clock of the outgoing command. The independent
// reference is a break plus eight pulses determined by address bits.
// The candidate may split each pulse into several literal or TX steps.
function command(check,steps){
  const addr=Array.from({length:7},(_,i)=>'a'+i).concat('false'),shift=addr.slice();
  const low=[range('t',0,209)],goals=[];
  for(let i=0;i<8;i++){
    const start=260+i*200;
    low.push(range('t',start,ite(addr[i],start+39,start+119)));
  }
  const required='(or '+low.join(' ')+')';
  let tick=0;
  for(const a of steps){
    assert.equal(a.op,'step');assert.equal(a.sample,null);
    const drive=a.mode==='od'?'(not '+shift[0]+')':bit(a.e,0);
    const value=a.mode==='od'?'false':a.mode==='msb'?shift[0]:a.mode==='lsb'?shift[7]:bit(a.v,0);
    const active=range('t',tick,tick+a.ticks-1);
    goals.push('(=> '+active+' (and '+eq(drive,required)+' (not '+value+') '+eq(a.v&14,0)+' '+eq(a.e&14,0)+'))');
    if(a.rot){
      if(['od','msb'].includes(a.mode))shift.push(shift.shift());
      else shift.unshift(shift.pop());
    }
    tick+=a.ticks;
  }
  assert.equal(tick,1780);
  const vars=Object.fromEntries(addr.slice(0,7).map(v=>[v,'Bool']));
  check('command',{...vars,t:'Int'},[range('t',0,1779)],goals);
}

// Reject any unexpected control flow, drive, dependency on another pin
// or sample outside the one explicit sample per bit. Durations and limits
// are extracted from the supplied source, never taken from the judge.
function shape(source){
  const code=parse(source);
  let k=25;
  function release(pin=null){
    const a=code[k++];
    assert.deepEqual([a.op,a.mode,a.v,a.e,a.rot,a.sample],['step','lit',0,0,0,pin]);
    return a.ticks;
  }
  function wait(level){
    const a=code[k++];
    assert.deepEqual([a.op,a.high,a.pin],['wait',level,0]);
    return a.limit;
  }
  const delay=release(),bits=[];
  for(let i=0;i<8;i++){
    const limit=wait(0),before=release(),after=release(0);
    assert.equal(wait(1),1,'release check must be a single sample');
    bits.push({limit,before,after});
  }
  const tail=release();
  assert.deepEqual(code.slice(k),[{op:'halt'}]);
  return {steps:code.slice(0,25),delay,bits,tail};
}

// Induction cut immediately before each falling-edge WAIT. Origin = the
// preceding synchronized fall. For bit zero it is 1660+3. Subsequent cuts
// use the preceding bit's own fall as origin. A late or absent transition
// is represented by any time strictly beyond its deadline, since the
// input histories agree up to and including the first failing tick.
function cell(check,image,i,kind,options={}){
  const {limit,before,after}=image.bits[i];
  const {family=false,example=false,control=false}=options;
  const max=i===0?320:250;
  const vars={gap:'Int',width:'Int',prev:'Int',prefix:'Int',g:'Int'};
  const assumptions=[range('prefix',0,(1<<i)-1),
    i?range('prev',32,145):eq('prev',120),
    kind==='missing'?'(> gap '+max+')':range('gap',190,max),
    kind==='overlong'?'(> width 145)':'(or (<= 32 width 50) (<= 80 width 145))',
    family?range('g',3,73):eq('g',image.delay)];
  if(example)assumptions.push(eq('gap',example.gaps[0]),eq('width',example.widths[0]));
  const start=i?'146':add(1780-1663,'g');
  const count=family?'(- 204 g)':limit;
  const deadline='(- '+add(start,count)+' 1)';
  // If the old low pulse is still visible, a level-sensitive WAIT
  // immediately consumes it. Otherwise its first possible match is
  // max(start,gap) as long as that lies inside the new low interval.
  const hit=ite('(< '+start+' prev)',start,ite('(< '+start+' gap)','gap',start));
  const sample=add(hit,1+before),probe=add(hit,1+before+after);
  const rise=add('gap','width');
  const high=t=>'(or (and (>= '+t+' prev) (< '+t+' gap)) (>= '+t+' '+rise+'))';
  const rx=add('(* 2 prefix)',ite(high(sample),1,0));
  const ref=add('(* 2 prefix)',ite('(<= width 50)',1,0));
  const goals=[range(start,0,add('gap',31)),eq(deadline,max)];
  if(kind==='missing'){
    // No STEP issues while waiting. RX is exactly the entry prefix.
    goals.push('(> '+hit+' '+deadline+')');
  }else{
    goals.push('(<= '+hit+' '+deadline+')', '(< '+hit+' '+rise+')',
      '(< '+probe+' '+add('gap',190)+')',eq(rx,ref));
    if(kind==='overlong'){
      goals.push('(not '+high(probe)+')',eq(probe,add('gap',145)));
    }else{
      goals.push(high(probe));
      // After a valid high sample the next instruction issues at the
      // induction cut, or the last literal hold leads into HALT.
      goals.push(i===7?eq(add(probe,1+image.tail),add('gap',250)):
        eq(add(probe,1),add('gap',146)));
    }
  }
  check((options.label||'bit')+'-'+i+'-'+kind,vars,assumptions,goals,control);
}
function prove(dir,original,fixed){
  const {check,solve}=suite();
  const good=shape(fixed),bad=shape(original),late=shape(guard(fixed,74));
  assert.equal(guard(fixed,1),original);
  assert.equal(good.delay,40);
  assert.equal(good.bits[0].limit,164);
  command(check,good.steps);
  for(let i=0;i<8;i++)for(const kind of ['valid','missing','overlong']){
    cell(check,good,i,kind);
    if(!i)cell(check,good,i,kind,{family:true,label:'guard-family'});
  }
  // Find the guard-74 false acceptance without supplying either the
  // peer's spacing or low width. Fix only the unrelated suffix for replay.
  discover(dir,late);
  // Recheck the concrete failures using the same cell obligations.
  cell(check,bad,0,'valid',{control:true,label:'original',example:{gaps:[200],widths:[120]}});
  cell(check,late,0,'overlong',{control:true,label:'guard74',example:witness});
  cell(check,shape(guard(fixed,2)),0,'missing',{control:true,label:'guard2'});
  const summary=solve(dir);
  assert.deepEqual(summary,{theorems:28,controls:3});
  return summary;
}
function discover(dir,image){
  const a=image.bits[0],entry=1780-1663+image.delay;
  // Even the earliest pulse has at least 145 low ticks here. On entry
  // the previous command has risen and this pulse cannot have ended.
  assert(entry>=120&&entry<=190+145);
  const script=[
    '(set-logic QF_LIA)','(declare-const gap Int)','(declare-const width Int)',
    '(assert (<= 190 gap 320))','(assert (> width 145))',
    '(define-fun hit () Int (ite (< gap '+entry+') '+entry+' gap))',
    '(assert (<= hit '+(entry+a.limit-1)+'))',
    '(define-fun check () Int (+ hit '+(1+a.before+a.after)+'))',
    '(assert (< check (+ gap 190)))','(assert (>= check (+ gap width)))',
    '(check-sat)','(get-value (gap width))',
    // A second solution would make this replay ambiguous.
    '(assert (or (distinct gap '+witness.gaps[0]+') (distinct width '+witness.widths[0]+')))',
    '(check-sat)',''
  ].join('\n');
  fs.writeFileSync(path.join(dir,'search.smt2'),script);
  const model=run(dir,'z3','-smt2','search.smt2');
  fs.writeFileSync(path.join(dir,'search.log'),model);
  assert.deepEqual(model.match(/\w+/g),['sat','gap',String(witness.gaps[0]),
    'width',String(witness.widths[0]),'unsat']);
  // Necessity. For this very same pulse show EVERY other positive
  // split of 204 fails. WAIT hits either the old command low or the
  // first data low. The next possible fault is the one-tick high check.
  const bound=[
    '(set-logic QF_LIA)','(declare-const guard Int)','(assert (<= 1 guard 203))',
    '(define-fun start () Int (+ 117 guard))',
    '(define-fun hit () Int (ite (< start 120) start (ite (< start 190) 190 start)))',
    '(define-fun probe () Int (+ hit '+(1+a.before+a.after)+'))',
    '(check-sat)','(assert (not (and (<= hit 320) (< hit 336)',
    ' (= (= probe 335) (<= 3 guard 73))',
    ' (=> (< guard 3) (<= 190 probe 335))',
    ' (=> (> guard 73) (> probe 335)))))','(check-sat)',''
  ].join('\n');
  fs.writeFileSync(path.join(dir,'bound.smt2'),bound);
  const result=run(dir,'z3','-smt2','bound.smt2');
  fs.writeFileSync(path.join(dir,'bound.log'),result);
  assert.deepEqual(result.trim().split(/\s+/),['sat','unsat']);
}
module.exports={guard,witness,prove};
