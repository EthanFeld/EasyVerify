'use strict';
const {assemble,listing}=require('../lib/isa');
const {optimize}=require('../lib/optimizer');
const {check}=require('../lib/check');
const {simulate}=require('../lib/sim');
const {reschedule}=require('../lib/reschedule');
const {design,publicCases,diff,evaluate}=require('./common');

// Selection uses the known-good witness and the conventional pass only.
// Take the first 12 qualifying tasks in generator order. No search outputs
// enter into qualification. The remaining 244 are reserved for evaluation.
const tasks=[];
for(const {id,source,witness} of require('./private/holdout')()){
  const ref=assemble(source);
  if(ref.length<40||ref.length>140)continue;
  const w=assemble(witness),goal=optimize(w,'peephole').words.length;
  if(goal<7||goal>20||optimize(ref,'peephole').words.length<=goal)continue;
  check(ref,w);
  tasks.push({id,source,witness,goal,trace:(tx,read)=>simulate(w,tx,read),name:'Mixed burst',description:''});
  if(tasks.length===12)break;
}
const schedule=design().map(({id,feedback})=>({id:tasks[Number(id.slice(1))-1].id,auto:feedback==='A'?'D':'C'}));
function submit(task,source,auto){
  if(!auto)return evaluate(task,source,true);
  const input=assemble(task.source),start=process.hrtime.bigint();
  const image=reschedule(input);
  const r={words:image.words,sizeOK:image.words.length<=task.goal,proof:image.proof,
    autoUs:Number(process.hrtime.bigint()-start)/1000,publicPassed:0};
  for(const {tx,read} of publicCases){
    const reason=diff(simulate(input,tx,read),simulate(image.words,tx,read));
    if(reason)r.firstFailure??=reason;
    else r.publicPassed++;
  }
  return r;
}
module.exports={tasks,schedule,submit,listing};
