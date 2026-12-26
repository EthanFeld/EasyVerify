'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {hex}=require('../../../lib/isa');
const {hardened}=require('../../../cluster/route/bus/majority');

function generate(cwd) {
  const {a,b,proof}=hardened();
  assert.equal(proof.period,334);
  const images=[a[0],a[1],a[3],a[7],b[3],b[7]];
  assert.deepEqual(a,[0,1,1,2,2,2,2,3].map(i=>images[i]));
  assert.deepEqual(b,[null,null,null,...[4,4,4,4,5].map(i=>images[i])]);
  const sizes=images.map(v=>4*v.length);
  assert(sizes.every(x=>x>0 && x<256));
  const lines=[
    'localparam integer BYTES_A='+Math.max(...sizes.slice(0,4))+', BYTES_B='+Math.max(...sizes.slice(4))+';',
    'function automatic [7:0] grant_size(input [2:0] kind);',
    '    case (kind)',
    ...sizes.map((n,k)=>'        '+k+': grant_size='+n+';'),
    '        default: grant_size=0;',
    '    endcase',
    'endfunction',
    'function automatic [31:0] grant_word(input [2:0] kind,input [5:0] pc);',
    '    case ({kind,pc})',
    ...images.flatMap((v,k)=>v.map((w,i)=>"        9'd"+(k*64+i)+": grant_word=32'h"+hex(w)+";")),
    '        default: grant_word=0;',
    '    endcase',
    'endfunction',''
  ];
  fs.writeFileSync(path.join(cwd,'grant_rom.vh'),lines.join('\n'));
  return {sizes};
}
module.exports={generate};
