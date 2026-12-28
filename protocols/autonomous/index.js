'use strict';
// A paired EasyVerify, one passive P2 -> P1 link. The only operations
// depending on payload values on the host are packing and copying bits.
const fs = require('node:fs');
const path = require('node:path');
const {compact,emit} = require('../../ev');

// The program counter remembers parity. Pin 0 feeds back the currently
// rotated data bit. Each path takes 14 clocks, including skipped terms.
function reducer() {
  const lines = ['; P0 is low at launch or carries the previous partial parity.',
    'branch 0 1 odd'];
  for (const [state,other] of [['even','odd'],['odd','even']]) {
    lines.push(state+':',
      'step 3 0 1 lsb 1',            // 1..3, issue next data bit
      'branch 1 0 skip'+state,       // 4, mask bit
      'branch 0 1 flip'+state,       // 5, read back the data
      'branch 0 0 keep'+state,       // 6, known zero
      'skip'+state+':','step 2 0 1',
      'keep'+state+':');
    for (const next of [state,other]) {
      if (next===other) lines.push('flip'+state+':','step 1 0 1');
      lines.push('branch 1 1 finish'+next, // 7, seventh term
        'step 2 0 1','wait 1 1 1',       // 10, check pulse
        'step 2 0 1','wait 1 0 1',       // 13, check quiet interval
        'branch 1 0 '+next);             // 14, known low
    }
  }
  lines.push('; Last bit dispatched at clock 91. Record parity at 98.',
    'finisheven:', 'step 5 0 1', 'wait 1 0 1', 'step 9 0 1 lit 0 p0', 'halt',
    'finishodd:', 'step 5 1 1', 'wait 1 0 1', 'step 4 1 1 lit 0 p0',
    'branch 1 1 clear', 'step 4 1 1', 'halt',
    'clear:', 'step 4 0 1', 'halt');
  return lines.join('\n')+'\n';
}

// B sends each coefficient, last-term flag, high strobe and low guard.
// TX bit 7 asks A to clear its carry after sampling the row's result.
function coefficients() {
  return [
    '.times 6', 'step 3 0 1 lsb 1', 'step 3 0 1', 'step 3 1 1', 'step 5 0 1', '.end',
    'step 3 0 1 lsb 1', 'step 6 1 1', 'step 5 0 1',
    'step 9 0 1 lsb 1', 'halt'
  ].join('\n')+'\n';
}

function build(dir) {
  const images={};
  for(const [name,source] of [['reducer',reducer()],['coefficients',coefficients()]]) {
    const {words}=compact(source);
    if (dir) {
      const stem=path.join(dir,name);
      emit(stem,words);
      fs.writeFileSync(stem+'.ev',source);
    }
    images[name]=words;
  }
  return images;
}

// Compile once per packet kind and length, with no packet values present.
// Each register bit is a bitset of formal input variables with the affine
// constant at bit n. Shifting individual symbols derives the masks for B.
function profile(width,n,checking=false) {
  if (!((width===5 && n===11) ||
      (width===16 && Number.isInteger(n) && n>=0 && n<=24 && n%8===0)))
    throw Error('expected an 11-bit IN field or zero to three DATA bytes');
  const polynomial=width===5?0x14:0xa001, one=1<<n;
  let r=Array(width).fill(one);
  for(let i=0;i<n;i++) {
    const feedback=r[0]^(1<<i);
    r=r.map((_,j)=>(r[j+1]||0)^((polynomial>>j)&1?feedback:0));
  }
  const stride=Math.ceil((n+1+Number(checking))/7);
  const masks=[];
  for (const reg of r) {
    // For checking, inject the matching received bit as another input.
    const terms=reg^one^(checking ? 1<<(n+1) : 0);
    for(let k=0;k<stride;k++)
      masks.push(((terms>>>(7*k))&127)|(k===stride-1?128:0));
  }
  return {width,n,stride,checking,masks};
}

// Return interleaved A and B bytes suitable for PUSH after CLEAR B0.
// No value-dependent table lookup, parity, polynomial or branch here.
function rows(layout,field,received) {
  const {width,n,stride,checking,masks}=layout;
  const bad=a=>!Array.isArray(a)||Array.from(a).some(b=>b!==0&&b!==1);
  if (bad(field)||field.length!==n) throw Error('invalid field bits');
  if (checking ? bad(received)||received.length!==width : received!==undefined)
    throw Error('invalid received bits for this profile');
  const result=[];
  for(let j=0;j<width;j++) {
    const data=field.concat(1,checking?[received[j]]:[]);
    for(let k=0;k<stride;k++) {
      let a=0;
      for(let i=0;i<7;i++) a|=(data[7*k+i]||0)<<i;
      result.push(a,masks[j*stride+k]);
    }
  }
  return result;
}

function read(layout,rx) {
  if (rx.length!==layout.masks.length || Array.from(rx).some(x=>x!==0&&x!==1))
    throw Error('incomplete or invalid RX result');
  return Array.from(rx).filter((_,i)=>(i+1)%layout.stride===0);
}

if (require.main===module) {
  const dir=path.resolve(__dirname,'../../out/autonomous');
  const images=build(dir);
  const layouts=[[5,11],[16,0],[16,8],[16,16],[16,24]].flatMap(([w,n])=>
    [profile(w,n),profile(w,n,true)]);
  fs.writeFileSync(path.join(dir,'profiles.json'),JSON.stringify(layouts,null,2)+'\n');
  console.log('Reducer',images.reducer.length,'words, coefficients',images.coefficients.length,
    'words and',layouts.length,'fixed profiles in',dir);
}
module.exports={build,profile,rows,read};
