'use strict';
// Exact transition evaluation for fully specified gates, conservative for X.
// An X can independently represent zero or one on every use, even if gates
// reconverge. A proof requires known values on every observable of interest.
const assert = require('node:assert/strict');
const X = 2;
const inverse = [1,0,X];
const and = new Uint8Array([0,0,0, 0,1,X, 0,X,X]);

function netlist(source) {
  const lines = source.trim().split(/\r?\n/);
  let pos = 0;
  const [type,...fields] = lines[pos++].split(' ');
  const [max,inputs,latches,outputs,gates] = fields.map(Number);
  assert.equal(type,'aag');
  assert.equal(fields.length,5);
  assert.equal(max,inputs+latches+gates);
  const value = new Uint8Array(2*max+2);
  const next = new Uint32Array(latches);
  const out = new Uint32Array(outputs);
  const ands = new Uint32Array(2*gates);
  function row() {return lines[pos++].split(' ').map(Number);}
  function literal(n,bound) {assert(Number.isInteger(n) && n>=0 && n<bound);}
  for (let i=0;i<inputs;i++) assert.deepEqual(row(),[2*(1+i)]);
  for (let i=0;i<latches;i++) {
    const [q,d] = row();
    assert.equal(q,2*(1+inputs+i));
    literal(d,value.length);
    next[i] = d;
  }
  for (let i=0;i<outputs;i++) {
    const [y] = row();
    literal(y,value.length);
    out[i] = y;
  }
  const begin = 2*(1+inputs+latches);
  for (let i=0;i<gates;i++) {
    const [q,a,b] = row();
    assert.equal(q,begin+2*i);
    literal(a,q); literal(b,q);
    ands[2*i]=a;
    ands[2*i+1]=b;
  }
  const names={};
  for (const line of lines.slice(pos)) {
    if (line==='c') break;
    const m=/^([io])(\d+) (\S+)$/.exec(line);
    if (m) names[m[3]]=m[1]==='i'?2*(1+Number(m[2])):out[Number(m[2])];
  }
  const ports=['clk','rst_n','in_valid','votes[0]','votes[1]','out_ready',
    'trip','cause[0]','cause[1]','cause[2]','cause[3]','in_ready','out_valid',
    'results','tag[0]','tag[1]','match_contract'];
  assert.deepEqual(Object.keys(names).sort(),ports.sort());
  assert.equal(inputs,6);
  assert.equal(outputs,11);
  function step(state,resetN,send,votes,ready) {
    value[0]=0;
    value[1]=1;
    value[names.clk]=X;  // one implicit edge per step
    value[names.rst_n]=resetN;
    value[names.in_valid]=send;
    value[names['votes[0]']]=votes===null?X:votes&1;
    value[names['votes[1]']]=votes===null?X:votes>>1;
    value[names.out_ready]=ready;
    for (let j=2;j<=2*inputs;j+=2) value[j+1]=inverse[value[j]];
    for (let i=0,j=2+2*inputs;i<latches;i++,j+=2) {
      value[j]=state[i];
      value[j+1]=inverse[state[i]];
    }
    for (let j=begin,i=0;j<value.length;i+=2,j+=2) {
      const bit=and[3*value[ands[i]]+value[ands[i+1]]];
      value[j]=bit;
      value[j+1]=inverse[bit];
    }
    const d=new Uint8Array(latches);
    for (let i=0;i<latches;i++) d[i]=value[next[i]];
    return d;
  }
  return {latches,gates,step,observe:name=>value[names[name]]};
}

// One six-pin temporal contract for the exact generated 2-leaf OR island.
// A reference class records only the expected slot, pending votes, and tag.
// Merge all history reaching a class, recheck successors on every widening.
module.exports = function check(source) {
  const {latches,gates,step,observe}=netlist(source);
  const boot=16*4*7, accept=7, offer=45;
  const queue=[], reached=new Map();
  let transitions=0, outputs=0;
  function insert(slot,tag,pair,state) {
    const key=[slot,tag,pair].join(',');
    const old=reached.get(key);
    if (!old) {
      const item={slot,tag,pair,state};
      reached.set(key,item);
      queue.push(item);
      return;
    }
    let changed=false;
    for (let i=0;i<latches;i++) {
      if (old.state[i]!==X && state[i]!==old.state[i]) {
        old.state[i]=X;
        changed=true;
      }
    }
    if (changed) queue.push(old);
  }

  const unknown=new Uint8Array(latches).fill(X);
  insert(-boot,0,null,step(unknown,0,X,null,X));
  while (queue.length) {
    const {slot,tag,pair,state}=queue.shift();
    const expected={
      in_ready:Number(slot===accept), out_valid:Number(slot===offer), trip:0, match_contract:1,
      'cause[0]':0, 'cause[1]':0, 'cause[2]':0, 'cause[3]':0,
      'tag[0]':tag&1,'tag[1]':tag>>1
    };
    if (slot===offer) expected.results=Number(pair!==0);
    function edge(send,votes,ready,nextSlot,nextTag=tag,nextPair=pair) {
      const d=step(state,1,send,votes,ready);
      transitions++;
      for (const [name,bit] of Object.entries(expected)) {
        assert.equal(observe(name),bit,
          'slot '+slot+' tag '+tag+' pair '+pair+' '+name+' expected '+bit+
          ' observed '+[0,1,'X'][observe(name)]);
      }
      insert(nextSlot,nextTag,nextPair,d);
    }
    if (slot===accept) {
      edge(0,null,X,accept);
      for (let v=0;v<4;v++) edge(1,v,X,accept+1,tag,v);
    } else if (slot===offer) {
      outputs++;
      edge(X,null,0,offer);
      edge(X,null,1,0,(tag+1)%4,null);
    } else edge(X,null,X,slot+1);
  }
  assert.equal(reached.size,boot+4*(accept+1+4*(offer-accept)));
  return {latches,gates,classes:reached.size,transitions,outputs};
};
