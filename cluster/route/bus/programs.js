'use strict';
const assert = require('node:assert/strict');
const {assemble,halt} = require('../../../lib/isa');
const {compile} = require('../program');
const {prove} = require('../proof');

// Keep every turn and sample tick intact. Only the last released interval
// grows. The leaf samples once at STEP issue regardless of its duration.
function stretch(words) {
  return words.map((word,i)=>{
    if (words[i+1]!==halt) return word;
    assert.equal(word>>>30,0);
    assert.equal(word>>>22&15,0);
    assert((word&511)+301 < 512);
    return word+301;
  });
}

// Local P0 carries the line, P1 hears the arbiter return on the same
// input wire as lane A. A denied sender occupies exactly the same time.
function programs(paired) {
  const tree=compile(2,'grant');
  const images=paired ? tree.images.map(stretch) : tree.images;
  const proof=prove({depth:2,op:'grant',images},{},paired?64:1,{phaseOffset:-1});
  assert.equal(proof.period,paired?334:33);
  assert.deepEqual(proof.levels[0].reads,[31]);
  const start=paired?32:0;
  const gate=paired ? [
    'step 31 0 0',
    'branch 1 1 send',
    'step 301 0 0',
    'halt',
    'send:'
  ] : [];
  const tx=assemble([...gate,
    'step 30 0 1',                   // start
    '.times 8','step 30 0 1 lsb 1','.end',
    'step 30 1 1',                   // stop
    'step 1 0 0',                    // release before chaining
    'halt'
  ].join('\n'));
  // Both receiver lanes hear the bus at local P1. Sample the middle of
  // each 30-tick cell, plus three ticks from drive to instruction.
  const data=assemble([
    'step '+(start+48)+' 0 0',
    '.times 8','step 30 0 0 lit 0 p1','.end',
    'wait 1 1 1',                    // fail on a low stop bit
    'step 12 0 0','halt'
  ].join('\n'));
  const flags=assemble([
    'step '+(start+18)+' 0 0',
    'step 270 0 0 lit 0 p1',         // start
    'step 13 0 0 lit 0 p1',          // stop
    'halt'
  ].join('\n'));
  const [leaf,relay,root]=images;
  const a=[root,relay,relay,...Array(4).fill(leaf),data];
  const b=[null,null,null,...Array(4).fill(paired?tx:null),flags];
  if(!paired) {
    a.push(...Array(4).fill(tx));
    b.push(...Array(4).fill(null));
  }
  return {a,b,tx,data,flags,proof};
}

module.exports={programs};
