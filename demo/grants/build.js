'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {createHash}=require('node:crypto');
const {replay}=require('../../fpga/tang20k/grant/check');
const {capture}=require('../../fpga/tang20k/grant/run.json');
const source=fs.readFileSync(path.join(__dirname,'../../fpga/tang20k/grant',capture.file));
assert.equal(createHash('sha256').update(source).digest('hex'),capture.sha256);
const log=JSON.parse(source);
replay(log);
const samples=log.records.slice(1);
const data=samples.map(r=>[r.raw,r.roundTripMs]);
const template=fs.readFileSync(path.join(__dirname,'experiment.html'),'utf8');
const html=template.replace('/*CAPTURE*/[]',JSON.stringify(data));
const file=path.join(__dirname,'index.html');
if(process.argv.includes('--check')) assert.equal(fs.readFileSync(file,'utf8')===html,true,
  'Offline page out of date. Run node demo/grants/build.js');

// Start the generated page in a minimal document and reach every request
// through the same event handlers as the offline visitor.
const nodes=new Map();
for(const [,id] of html.matchAll(/\bid="([^"]+)"/g)){
  assert(!nodes.has(id),'duplicate id '+id);
  nodes.set(id,{setAttribute(key,v){this[key]=v;}});
}
const getElementById=id=>{assert(nodes.has(id),'missing '+id);return nodes.get(id);};
const read=id=>getElementById(id).textContent;
const click=id=>getElementById(id).onclick();
const binary=n=>n.toString(2).padStart(4,'0');
const [,script]=html.match(/<script>([\s\S]+)<\/script>/);
vm.runInNewContext(script,{document:{getElementById}},{timeout:2000});
function check(t){
  const record=samples[t], b=Buffer.from(record.raw,'hex');
  assert.equal(read('token'),'0x'+record.raw.slice(8,10).toUpperCase());
  const packet=['magic','seq','echo','hi','lo','data','flags','cycles','error','xor']
    .map(read).join('').replace(/ /g,'').toLowerCase();
  assert.equal(packet,record.raw);
  assert.equal(read('drivers'),binary(b[5]&15));
  assert.equal(read('raw'),binary(b[5]>>4));
  assert.equal(read('byte'),b[7]===3?'—':'0x'+read('data'));
  assert.equal(read('check'),'Monitor clear');
  assert.equal(read('time'),'373 FPGA clocks · '+record.roundTripMs.toFixed(1)+' ms host round trip');
  const [x,y,z]=[1,2,3].map(i=>parseInt(read('a'+i),2));
  assert.equal(z,b[5]>>4);
  assert.equal((x&y)|(x&z)|(y&z),b[5]&15);
  for(let i=0;i<4;i++){
    assert.equal(getElementById('r'+i)['aria-pressed'],String(!!(t&(1<<i))));
    assert.equal(getElementById('p'+i)['aria-pressed'],String(i===(t>>4&3)));
    assert.equal(getElementById('f'+i)['aria-pressed'],String(i===(t>>6)));
  }
}
check(255);
for(let t=0;t<256;t++){
  click('idle');
  for(let i=0;i<4;i++) if(t&(1<<i)) click('r'+i);
  click('p'+(t>>4&3));
  click('f'+(t>>6));
  check(t);
}
click('fallback');check(0x37);
click('all');check(255);
click('r3');check(247);
if(!process.argv.includes('--check')) fs.writeFileSync(file,html);
console.log('PASS offline grant replay, 256 recorded packets, controls, sample diagram and presets');
