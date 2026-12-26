'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {compact}=require('../../../ev');
const {hex}=require('../../../lib/isa');

module.exports=function emitSerial(cwd){
  const serial=['rx','tx'].map(n=>{
    const file=path.join(__dirname,n+'.ev');
    const src=fs.readFileSync(file,'utf8');
    const {words}=compact(src);
    console.log(n,words.length,'words');
    return words;
  });
  const lines=['localparam integer RX_BYTES='+serial[0].length*4+', TX_BYTES='+serial[1].length*4+';',
    'function automatic [31:0] program_word(input integer tx, input [5:0] pc);',
    '  begin','    case ({tx[0],pc})'];
  serial.forEach((image,lane)=>image.forEach((w,i)=>lines.push("      7'd"+(64*lane+i)+": program_word = 32'h"+hex(w)+";")));
  lines.push('      default: program_word = 0;','    endcase','  end','endfunction','');
  fs.writeFileSync(path.join(cwd,'serial.vh'),lines.join('\n'));
};
