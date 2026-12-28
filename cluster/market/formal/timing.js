'use strict';
// Compose the guaranteed pad intervals checked by proof.js and book-test.js.
// Each possible read gets its own delay. The launch of a given wrapper
// stays fixed throughout its burst. Clock zero is the earliest start.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {run,work}=require('../../fabric/tools');
const {bots,period}=require('../policy');
const {build}=require('..');
const {prove}=require('../proof');
const dir=work('market-timing');
prove(build());
assert.equal(period,240);
function integer(n){return n<0?'(- '+(-n)+')':String(n);}
const body=['(set-logic QF_LIA)'],laws={sample:[],ownership:[],deadline:[]};
function variable(name,low,high){
  body.push('(declare-const '+name+' Int)','(assert (<= '+low+' '+name+' '+high+'))');
  return name;
}
const launch=Array.from({length:24},(_,i)=>variable('s'+i,0,1));
body.push('(assert (or '+launch.map(s=>'(= '+s+' 0)').join(' ')+'))');
const at=(i,t)=>'(+ '+launch[i]+' '+integer(t)+')';
const before=(a,b)=>'(<= '+a+' '+b+')';
const within=(v,start,end)=>'(and (<= '+start+' '+v+') (< '+v+' '+end+'))';
function sample(src,dst,read,start,end){
  const delay=variable('d'+laws.sample.length,3,5);
  laws.sample.push(within('(- '+at(dst,read)+' '+delay+')',at(src,start),at(src,end)));
}
for(const side of [0,7]){
  for(let j=1;j<=15;j++){
    const parent=j===1?0:side+(j>>1),child=j>=8?j+7:side+j;
    const h=3-Math.floor(Math.log2(j)),up=32+32*h,down=208-16*h;
    for(const start of [up,up+10]){
      for(const t of [start+6,start+7])sample(child,parent,t,start,start+10);
    }
    if(h)sample(parent,child,down+7,down,down+16);
    else for(const t of [217,218,219])sample(parent,child,t,down,down+16);
    laws.ownership.push(before(at(child,up+20),at(parent,down)),
      before(at(parent,down+16),at(child,period+(h?0:32))));
    if(h)sample(child,child,6,0,7);
  }
}
for(const [i,b] of bots.entries()){
  const n=15+i;
  const source=typeof b.input==='number'?15+b.input:b.input==='lag'?23:0;
  // Includes direction, last print and peer holding. For the first row
  // the pad defaults supply the same values throughout this interval.
  sample(source,n,1,-20,0);
  sample(n,n,0,-20,2);
  sample(n,n,7,2,8);
  sample(n,n,31,-16,32); // idle P1
  for(const t of [51,52,219])sample(n,n,t,8,220);
  sample(n,n,226,220,240);
  laws.deadline.push(within('(- '+at(0,160)+' '+at(n,32)+')',127,130),
    before(at(n,220),221),before(at(n,208),209));
}
sample(0,0,176,160,240);
sample(0,0,177,160,240);
for(let n=0;n<24;n++)laws.deadline.push(before(at(n,64*period),15361));
function query(name,assertion,expected,extra=[]){
  const file=name+'.smt2';
  const lines=[...body,...extra,'(assert '+assertion+')','(check-sat)'];
  if(expected==='sat')lines.push('(get-value ('+launch.join(' ')+'))');
  fs.writeFileSync(path.join(dir,file),lines.join('\n')+'\n');
  const output=run(dir,'z3',file);
  fs.writeFileSync(path.join(dir,name+'.log'),output);
  assert.equal(output.trim().split(/\s+/)[0],expected,name);
}
for(const [name,rules] of Object.entries(laws)){
  query(name,'(not (and '+rules.join(' ')+'))','unsat');
  console.log('PASS',rules.length,name,'obligations');
}
// Reach the maximum lag and maximum makespan together, ruling out a
// vacuous bound. In a separate legal schedule, reach the early endpoint.
query('latest','(and (= (- '+at(0,160)+' '+at(15,32)+') 129) (= '+at(16,220)+' 221) (= '+at(16,15360)+' 15361))','sat');
query('earliest','(= (- '+at(0,160)+' '+at(15,32)+') 127)','sat');
// Profile 3 gives ONLY node 5's left bid link six clocks of delay.
// The first threshold check now samples bot 2 one tick before launch
// of its bid. The real wrapper replay checks the resulting price.
query('late-bid','(= (- '+at(5,38)+' 6) '+at(17,31)+')','sat',
  launch.map((s,i)=>'(assert (= '+s+' '+Number(i===17)+'))'));
console.log('PASS tight price latency 127..129, all positions by t=221, burst <=15361 clocks');
console.log('PASS out-of-contract 6-clock delay can read the previous idle level');
