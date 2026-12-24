'use strict';
// Held-out generator. This file uses only standalone assembly transformations.
// Each source is derived from its known-good witness before any optimization.
// Calling the generator does not read any toolchain files or experimental data.
module.exports = function holdout(seed=0x98a17755, count=256) {
  if(!Number.isInteger(count)||count<1||count>10000) throw Error('bad count');
  let state=seed>>>0;
  function pick(n) {
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state*n/4294967296);
  }
  const one=xs=>xs[pick(xs.length)];
  const coin=n=>pick(100)<n;
  const sample=()=>coin(36)?'p'+pick(4):'-';
  const step=(t,v,e,m='lit',r=0,s='-')=>({t,v,e,m,r,s});
  const wait=()=>['wait',pick(4),pick(2),one([1,2,3,4,7,9,13,23])].join(' ');
  const spell=a=>typeof a==='string'?a:['step',a.t,a.v,a.e,a.m,a.r,a.s].join(' ');
  const text=xs=>xs.map(spell).join('\n')+'\n';
  function randomStep(long=false) {
    const m=one(['lit','lit','lsb','msb','od']);
    const t=long?one([1,2,127,255,256,257,509,510,511,512]):1+pick(12);
    return step(t,pick(16),pick(16),m,pick(2),sample());
  }
  const repeat=(a,n)=>Array.from({length:n},()=>a).flat();
  // Mixed-width cells. Continuation can be literal, sourced from the data
  // register or separated by synchronization. Templates contain no labels.
  function cell(family,width) {
    const a=Array.from({length:width},()=>randomStep(family===5));
    if(family===1) {
      for(const x of a) {
        x.m=one(['msb','msb','lsb','lsb','od']);
        x.r=pick(2);
        x.s=sample();
      }
    }
    if(family===2) {
      a[0]=wait();
      if(width>=4) a[2]=wait();
      a[1].m='od';
      a[1].r=1;
    }
    if(family===3) {
      const seam=step(2+pick(10),pick(16),pick(16),one(['lit','lsb','msb','od']));
      a[0]=seam;
      a[width-1]={...seam,t:2+pick(10)};
    }
    if(family===4) {
      const v=pick(16),e=pick(16);
      for(let i=0;i<width;i++) {
        a[i]=step(1+pick(18),v,e,'lit',pick(2),i===0?'p'+pick(4):sample());
      }
    }
    if(family===7 && width>=3) {
      a[0]=wait();
      a[width-1]=step(1+pick(15),0,0);
    }
    return a;
  }

  // Preserve all sample instants and the register order at every wait/branch.
  function expand(a) {
    if(typeof a==='string') return [a];
    if(a.m==='lit' && !a.r && a.t>=8 && coin(21)) {
      // A complete byte turn can hide in a constant pulse.
      return Array.from({length:8},(_,i)=>({...a,t:i===7?a.t-7:1,r:1,s:i?'-':a.s}));
    }
    if((a.m==='msb'||a.m==='lsb') && a.t>=3 && coin(39)) {
      // A shift followed by its inverse exposes the original data bit at
      // the opposite end, even on the clock between the two operations.
      const t=1+pick(a.t-2), u=1+pick(a.t-t-1);
      return [{...a,t,r:1},{...a,t:u,m:a.m==='msb'?'lsb':'msb',r:1,s:'-'},
              {...a,t:a.t-t-u,s:'-'}];
    }
    if(a.t>1 && coin(63)) {
      const t=1+pick(a.t-1);
      return [{...a,t,r:0},{...a,t:a.t-t,s:'-'}];
    }
    return [{...a}];
  }
  function rewrite(plan) {
    const parts=plan.flatMap(expand), result=[];
    for(let i=0;i<parts.length;i++) {
      const a=parts[i], b=parts[i+1];
      if(typeof a==='string') { result.push(a);continue; }
      if(b && typeof b!=='string' && b.m==='lit' && (a.m==='lit'||a.m==='lsb') &&
        a.r!==b.r && coin(49)) [a.r,b.r]=[b.r,a.r];
      const prev=result.at(-1);
      if(prev && typeof prev!=='string' && prev.m===a.m && !prev.r && a.s==='-' &&
        prev.v===a.v && prev.e===a.e && prev.t+a.t<=512 && coin(70)) {
        prev.t+=a.t; prev.r=a.r;
      } else result.push(a);
    }
    for(const a of result) {
      if(typeof a==='string') continue;
      if(a.m!=='lit') a.v=(a.v&14)+pick(2);
      if(a.m==='od') a.e=(a.e&14)+pick(2);
    }
    return result;
  }
  const cases=[];
  for(let i=0;i<count;i++) {
    const family=i%8;
    for(let tries=0;;tries++) {
      if(tries>500) throw Error('could not fit generated task');
      const width=family===3?3+pick(6):family===2?2+pick(7):1+pick(8);
      const trips=family===5?2+pick(7):one([2,3,4,5,7,8,9,11,13,15,16,17,19,23,31,32,33]);
      let plan=[];
      if(coin(66)) plan.push(randomStep());
      if(coin(23)) plan.push(wait());
      if(family===6) {
        plan.push('branch '+pick(4)+' '+pick(2)+' path_b',
          ...repeat(cell(one([0,1,2]),2+pick(2)),2+pick(4)),'halt','path_b:',
          ...repeat(cell(one([0,1,3]),3),2+pick(4)));
      } else {
        plan.push(...repeat(cell(family,width),trips));
        if(family===7) {
          if(coin(50)) plan.push(randomStep());
          plan.push(...repeat(cell(one([0,1,2,3]),3+pick(6)),2+pick(15)));
        }
      }
      if(coin(32)) plan.push(wait());
      if(coin(67)) plan.push(randomStep());
      plan.push('halt');
      const changed=rewrite(plan);
      const max=family===6?64:512;
      if(changed.length>max || plan.length>max || text(plan)===text(changed)) continue;
      // Bound long constant trains. Avoid streams where every time boundary
      // can be coalesced, which can swamp a bounded performance experiment.
      if(family===4 && changed.length>230) continue;
      cases.push({id:'H'+String(i+1).padStart(3,'0'),source:text(changed),witness:text(plan)});
      break;
    }
  }
  return cases;
};

if(require.main===module) {
  const {assemble}=require('../../lib/isa');
  const {check}=require('../../lib/check');
  const {optimize}=require('../../lib/optimizer');
  const tasks=module.exports();
  let fit=0, branches=0, stalls=0, large=0, packed=0;
  for(const task of tasks) {
    const src=assemble(task.source), wit=assemble(task.witness);
    const reference=optimize(wit,'peephole').words;
    const compressed=optimize(src,'peephole').words;
    check(src,wit); check(src,reference); check(src,compressed);
    if(reference.length<=64) fit++;
    if(compressed.length<=64) packed++;
    if(src.length>64) large++;
    if(task.source.includes('branch ')) branches++;
    if(task.source.includes('wait ')) stalls++;
  }
  console.log({tasks:tasks.length,fit,packed,branches,stalls,large});
}
