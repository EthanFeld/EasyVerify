'use strict';
// Product invariant for the independently read source and the emitted bytes.
// Every query uses the actual next-state function generated from execute.vh.
const assert=require('node:assert/strict');
const {parse,read}=require('./reader');
const bv=(n,b)=>{assert(Number.isInteger(n)&&n>=0&&n<2**b);return '(_ bv'+n+' '+b+')';};
const cat=(...xs)=>xs.reduceRight((acc,x)=>'(concat '+x+' '+acc+')');
const bit=(s,i)=>'((_ extract '+i+' '+i+') '+s+')';
const sel=(p,x,y)=>'(ite '+p+' '+x+' '+y+')';
const eq=(a,b)=>'(= '+a+' '+b+')';
const add=(a,n)=>n?'(bvadd '+a+' '+bv(n,16)+')':a;
const rotated=q=>'((_ rotate_right '+q+') Q)';
const input=n=>'(|isa_n '+n+'| s)';
const prelude=[
  '(declare-const s |isa_s|)',
  '(declare-const Q (_ BitVec 8))',   // transmit at start of this straight-line region
  '(declare-const L (_ BitVec 8))',   // retained pads on entry
  '(declare-const k (_ BitVec 16))',  // any clock of the current intersection
  '(define-fun P () (_ BitVec 4) '+input('pins')+')',
  '(define-fun R () (_ BitVec 8) '+input('rx')+')',
  '(define-fun B () (_ BitVec 8) '+input('tx')+')',
  '(define-fun C () Bool '+input('chain')+')'
].join('\n')+'\n';
function drive(a,q){
  const s=rotated(q);
  let p0=bit(bv(a.v,4),0), en=bit(bv(a.e,4),0);
  if(a.mode==='lsb')p0=bit(s,0);
  if(a.mode==='msb')p0=bit(s,7);
  if(a.mode==='od'){p0='#b0';en='(bvnot '+bit(s,7)+')';}
  return cat(bv(a.v>>1,3),p0,bv(a.e>>1,3),en);
}
// Each queued pair stores the two PCs, STEP ages, pre-issue rotation offsets,
// machine repeat counter and (only when a STEP straddles a boundary) its latch.
function product(source,bytes){
  const left=parse(source),right=read(bytes);
  const todo=[],seen=new Set(),nodes=[];
  function visit(i,j,r=0,a=0,b=0,x=0,y=0,latch='L'){
    assert(i<left.length&&j>=0&&j<right.length,'execution leaves image');
    const key=[i,j,r,a,b,x,y,latch].join('/');
    if(seen.has(key))return;
    seen.add(key);
    todo.push({i,j,r,a,b,x,y,latch});
  }
  visit(0,0);
  while(todo.length){
    const {i,j,r,a,b,x,y,latch}=todo.pop();
    const u=left[i],v=right[j];
    assert.equal(u.op,v.op,'control mismatch at source '+i+' / binary '+j);
    let length=1,age='#x0000',old='L',shift='Q',status='#b100',pc=bv(j,6);
    let elapsed='#x0000',remain=bv(r,4),out='Q',rx='R',pads='L';
    const first=eq('k','#x0000');
    if(u.op==='step'){
      length=Math.min(u.ticks-a,v.ticks-b);
      assert(length>0);
      const endA=a+length===u.ticks,endB=b+length===v.ticks;
      const last=eq('k',bv(length-1,16));
      const xf=(x+(u.rot?(['od','msb'].includes(u.mode)?7:1):0))%8;
      const yf=(y+v.delta)%8;
      let next=j,rep=r;
      if(endB){
        rep=v.extra?(r===0?v.extra:r-1):r;
        next=v.extra&&rep!==0?j-v.back:j+1;
      }
      pads=drive(u,x);
      old=sel(first,latch,pads);
      age=add('k',b);
      shift=b?rotated(yf):sel(first,rotated(y),rotated(yf));
      out=rotated(yf);
      if(a===0&&u.sample!==null)rx=sel(first,cat('((_ extract 6 0) R)',bit('P',u.sample)),'R');
      pc=sel(last,bv(next,6),pc);
      elapsed=endB?sel(last,'#x0000',add(age,1)):add(age,1);
      remain=sel(last,bv(rep,4),remain);
      visit(i+Number(endA),next,rep,endA?0:a+length,endB?0:b+length,
        endA?xf:x,endB?yf:y,endA&&endB?'L':pads);
    }else{
      assert(!a&&!b&&x===y,'rotation or age mismatch at control boundary '+i);
      if(u.op==='halt'){
        // HALT retires old R. Both programs may chain to their initial pair.
        status=sel('C','#b100','#b010');
        pc=sel('C','#b000000',pc);
        remain=sel('C','#x0',remain);
        rx=sel('C','#x00','R');out=sel('C','B','Q');
      }else{
        const hit=eq(bit('P',u.pin),bv(u.high,1));
        if(u.op==='branch'){
          pc=sel(hit,bv(v.target,6),bv(j+1,6));
          visit(u.target,v.target,r);
        }else{
          age='k';length=u.limit;
          const timeout='(and (not '+hit+') '+eq('k',bv(u.limit-1,16))+')';
          status=sel(timeout,'#b011','#b100');
          pc=sel(hit,bv(j+1,6),pc);
          elapsed=sel(hit,'#x0000',sel(timeout,'k',add('k',1)));
          pads=sel(timeout,'#x00','L');
        }
        visit(i+1,j+1,r);
      }
    }
    const expect=cat(status,pc,elapsed,remain,out,rx,pads);
    const conditions=[eq(input('word'),bv(v.w,32)),eq(input('pc'),bv(j,6)),
      eq(input('remaining'),bv(r,4)),eq(input('elapsed'),age),eq(input('shift'),shift),
      eq(cat(input('value'),input('oe')),old),'(bvule k '+bv(length-1,16)+')'];
    const query=['(push 1)',...conditions.map(c=>'(assert '+c+')'),
      '(define-fun expected () (_ BitVec 53) '+expect+')',
      '(define-fun actual () (_ BitVec 53) '+input('result')+')',
      '(check-sat)','(assert (distinct actual expected))','(check-sat)','(pop 1)'].join('\n');
    nodes.push({i,j,r,a,b,length,query});
  }
  return {nodes,expanded:left.length,words:right.length};
}
module.exports={product,prelude};
