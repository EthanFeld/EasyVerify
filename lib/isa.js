'use strict';
// Numeric words are unsigned. All clocks refer to the synchronized core boundary.
function integer(v, max, name, min = 0) {
  if (!Number.isInteger(v) || v < min || v > max) throw Error(name+' must be '+min+'..'+max+' (got '+v+')');
  return v;
}
function step(t, v, e, m = 0, r = 0, s = 0) {
  return (integer(v,15,'value')<<26 | integer(e,15,'oe')<<22 |
    integer(m,3,'mode')<<20 | integer(r,1,'rotate')<<19 | integer(s,4,'sample')<<16 |
    (integer(t,512,'duration',1)-1)) >>> 0;
}
function wait(pin, level, limit) {
  return (0x40000000 | integer(pin,3,'pin')<<28 | integer(level,1,'level')<<27 |
    (integer(limit,65536,'timeout',1)-1)) >>> 0;
}
function branch(pin, level, addr) {
  return (0x80000000 | integer(pin,3,'pin')<<28 | integer(level,1,'level')<<27 | integer(addr,63,'address')) >>> 0;
}
function loop(w, width, trips) {
  if ((w>>>30)!==0 || (w&0xfe00)!==0) throw Error('Repeat must end on a plain STEP');
  return w | ((integer(width,8,'span',1)-1)<<13) | ((integer(trips,16,'trips',2)-1)<<9);
}
const halt = 0xc0000000;
function describe(w) {
  const pin=w>>>28&3, level=w>>>27&1;
  switch(w>>>30){
    case 0: {
      const extra=w>>>9&15;
      return ['step',(w&511)+1,w>>>26&15,w>>>22&15,['lit','lsb','msb','od'][w>>>20&3],
        w>>>19&1,(w>>>16&7)?'p'+((w>>>16&7)-1):'-'].join(' ') +
        (extra?'   ; repeat last '+((w>>>13&7)+1)+' words '+extra+' more times':'');
    }
    case 1: return ['wait',pin,level,(w&65535)+1].join(' ');
    case 2: return ['branch',pin,level,'@'+(w&63)].join(' ');
    case 3: return 'halt';
  }
}
function listing(words) {
  return words.map((w,i)=>String(i).padStart(3)+'   '+hex(w)+'   '+describe(w)).join('\n')+'\n';
}
function hex(w) {return (w>>>0).toString(16).padStart(8,'0');}

// .times is intentionally just source expansion. Hardware repeat fields belong to the optimizer.
function assemble(src) {
  const statements=[], labels=new Map();
  let group=null;
  for(const [k,raw] of src.split(/\r?\n/).entries()){
    let line=raw.split(';')[0].trim();
    if(!line) continue;
    const lineno=k+1;
    const fail=msg=>{throw Error('line '+lineno+': '+msg);};
    if(/^[A-Za-z_]\w*:$/.test(line)){
      const label=line.slice(0,-1);
      if(group||labels.has(label))fail('invalid or duplicate label '+label);
      labels.set(label,statements.length);
      continue;
    }
    const tokens=line.split(/\s+/);
    if(tokens[0]==='.times'){
      if(group||tokens.length!==2) fail('use .times count, no nesting');
      group={count:integer(Number(tokens[1]),64,'repeat count',1),body:[]};
    } else if(tokens[0]==='.end'){
      if(!group||tokens.length!==1||!group.body.length)fail('unmatched or empty .end');
      if(group.count*group.body.length>512)fail('expansion exceeds 512 words');
      for(let i=0;i<group.count;i++) statements.push(...group.body);
      group=null;
    } else (group?group.body:statements).push({tokens,lineno});
    if(statements.length>512)fail('source exceeds 512 expanded words');
  }
  if(group)throw Error('missing .end');
  const words=statements.map(({tokens,lineno})=>{
    const [op,...a]=tokens;
    try {
      if(op==='halt'&&a.length===0)return halt;
      if(op==='wait'&&a.length===3)return wait(...a.map(Number));
      if(op==='branch'&&a.length===3&&labels.has(a[2]))return branch(+a[0],+a[1],labels.get(a[2]));
      if(op==='step'&&a.length>=3&&a.length<=6){
        const m=['lit','lsb','msb','od'].indexOf(a[3]??'lit');
        const s=['-','p0','p1','p2','p3'].indexOf(a[5]??'-');
        return step(+a[0],+a[1],+a[2],m,+(a[4]??0),s);
      }
      throw Error('unknown instruction, wrong operands or undefined label');
    }catch(e){throw Error('line '+lineno+': '+e.message);}
  });
  if(words.at(-1)!==halt)throw Error('program must end with halt');
  if(words.length>64&&words.some(w=>w>>>30===2))throw Error('branching source must fit 64 words');
  split(words);
  return words;
}

// Build ordered basic blocks. No jump into an active repeat or overlapping repeats.
function split(words) {
  if(!Array.isArray(words)||!words.length||words.length>512||words.at(-1)!==halt)throw Error('invalid program length or missing halt');
  const cuts=new Set([0,words.length]);
  words.forEach((w,i)=>{
    integer(w,0xffffffff,'word');
    const op=w>>>30;
    if(op===2){
      if((w&63)>=words.length||(w&0x07ffffc0))throw Error('invalid branch at '+i);
      cuts.add(w&63);
    }
    if(op>=2)cuts.add(i+1);
    if(op===3&&w!==halt || op===1&&(w&0x07ff0000) || op===0&&((w>>>16&7)>4||(!(w&0x1e00)&&(w&0xe000))))
      throw Error('reserved bits at '+i);
  });
  const order=[...cuts].sort((a,b)=>a-b);
  return order.slice(0,-1).map((start,i)=>{
    const seq=words.slice(start,order[i+1]);
    const term=(seq.at(-1)>>>30)>=2?seq.pop():null;
    let used=-1;
    seq.forEach((w,k)=>{
      if(w>>>30===0&&(w&0x1e00)){
        if(k-(w>>>13&7)<=used)throw Error('repeat overlaps another repeat or basic block boundary');
        used=k;
      }
    });
    return {seq,term,target:term!==null&&term>>>30===2?order.indexOf(term&63):null};
  });
}
module.exports={step,wait,branch,loop,halt,hex,listing,assemble,split};
