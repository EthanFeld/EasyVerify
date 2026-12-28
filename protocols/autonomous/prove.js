'use strict';
// Two independent obligations. Exhaust one 108-clock row, then check
// each fixed-length CRC map symbolically over GF(2).
const assert=require('node:assert/strict');
const {simulate}=require('../../lib/sim');
const {build,profile}=require('./index');

function checkRows({reducer,coefficients}) {
  const expected=new Uint8Array(108);
  let count=0;
  for(let b=0;b<256;b++) {
    const source=simulate(coefficients,b,()=>0,108);
    assert(!source.fault && source.cycles===108);
    for(let t=0;t<108;t++) {
      const i=Math.floor(t/14), d=t%14;
      const bit=t>=98 ? b>>7 : d<3 ? (b>>i)&1 : d<6 ? Number(i===6) : Number(d<9);
      assert(source.oe[t]===1 && source.value[t]===bit);
    }
    for(let a=0;a<256;a++) for(let carry=0;carry<=1;carry++) {
      let parity=carry;
      for(let i=0;i<7;i++) parity^=(a&b)>>i&1;
      const next=b>>7?0:parity;
      expected.fill(0);
      expected[0]=carry;
      for(let i=0;i<7;i++) {
        const at=14*i;
        expected.fill((a>>i)&1,at+1,at+5+((b>>i)&1));
      }
      expected.fill(parity,92,103);
      expected.fill(next,103);
      // Match the expected A trace at every tick to justify using it as
      // delayed feedback. Tick 0 holds the prior row's latch on a chained
      // launch. simulate starts with clear pads, overwritten at tick 1.
      for(let lag=2;lag<=4;lag++) {
        const x=simulate(reducer,a,t=>t<lag ? carry :
          expected[t-lag] | (source.value[t-lag]<<1),108);
        assert(!x.fault && x.cycles===108 && x.rx[107]===parity);
        for(let t=1;t<108;t++)
          if (x.value[t]!==expected[t] || x.oe[t]!==1)
            throw Error('wrong A drive at '+[a,b,carry,lag,t].join('/'));
        count++;
      }
    }
  }
  console.log('PASS',count,'packed row executions covering both carries, all TX pairs and 2/3/4-clock feedback');
}

function checkProfiles() {
  // A column is a bitset of independent variables, including a constant.
  // Verify that the whole packet always has the USB residue. The ordinary
  // polynomial divider shifts left, opposite to profile()'s mask synthesis.
  let count=0;
  for(const [w,n] of [[5,11],[16,0],[16,8],[16,16],[16,24]]) {
    const one=1<<n, poly=w===5?5:0x8005, residue=w===5?0x0c:0x800d;
    const input=Array.from({length:n},(_,i)=>1<<i);
    let generated;
    for(const checking of [false,true]) {
      const {masks,stride}=profile(w,n,checking);
      assert(masks.length===w*stride && masks.length<=64);
      const columns=[];
      for(let j=0;j<w;j++) {
        let terms=0;
        for(let k=0;k<stride;k++) {
          const byte=masks[j*stride+k];
          assert.equal(byte>>7,Number(k===stride-1));
          terms|=(byte&127)<<(7*k);
        }
        columns.push(terms);
      }
      if (checking) {
        // Each output must be its own generated bit XOR its own received
        // bit. The host copies the latter into column n+1 for this group.
        assert.deepEqual(columns,generated.map(col=>col^(1<<(n+1))));
      } else {
        generated=columns;
        assert(columns.every(col=>col>=0 && col<2*one));
        let state=Array(w).fill(one);
        for (const symbol of input.concat(columns)) {
          const feedback=state.pop()^symbol;
          state.unshift(0);
          for(let k=0;k<w;k++) if ((poly>>k)&1) state[k]^=feedback;
        }
        assert.deepEqual(state,Array.from({length:w},(_,k)=>((residue>>k)&1)*one));
      }
      count++;
    }
  }
  console.log('PASS',count,'symbolic generation and comparison maps for arbitrary IN fields and 0..3 DATA bytes');
}

if(require.main===module) {
  checkProfiles();
  checkRows(build());
}
module.exports={checkProfiles,checkRows};
