'use strict';
// Chosen before the first hand-in. One public nominal byte plus three held-out
// bytes. Independently vary arrival time and each half-cycle of external clocks.
const {createHash} = require('node:crypto');
const {tasks} = require('./spec');
const seed = 'aad13d132e16678baf91aa2ae8bb78afc151f998857e4399';
const vectors = tasks.map(({id,example}) => {
  const rnd = createHash('sha256').update(seed+'/'+id).digest();
  const raw = rnd[0] === 0 || rnd[0] === example || rnd[0] === 255 ? 0x52 : rnd[0];
  const values = id==='ds1302' ? [example,0,0x59,0x38] : [example,0,255,raw];
  return {id, cases:values.map((x,i)=>{
    const jitter = createHash('sha256').update(seed+'/'+id+'/'+i).digest();
    return {x,at:[20,300,90+Math.floor(rnd[1]/2),30+Math.floor(rnd[2]/2)][i],
            half:[...jitter.subarray(0,20)]};
  })};
});
module.exports={vectors};
