'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const assert=require('node:assert/strict');
const {build}=require('./viewer');
const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8').replace(/\r\n/g,'\n');
const nodes={};
for(const [,id] of html.matchAll(/\bid="([\w-]+)"/g))
  nodes[id]={style:{},setAttribute(k,v){this[k]=v;},clientWidth:300,scrollLeft:0};
nodes.report.textContent=html.match(/id="report">([^<]+)<\/script>/)[1];
const report=JSON.parse(nodes.report.textContent);
assert(build(report)===html,'walkthrough and template disagree');
assert(!/<(?:script|link|img|iframe)\b[^>]*\s(?:src|href)=|\bfetch\(|\bXMLHttpRequest\b/i.test(html));
vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],
  {document:{getElementById:id=>nodes[id]}},{timeout:10000});
const value=id=>nodes[id].textContent;
const press=id=>nodes[id].onclick();
const select=n=>{nodes.cursor.value=n;nodes.cursor.oninput();};
assert.equal(value('reply'),'NAK');
assert.equal(value('crc'),'0x0E ✓');
assert.equal(value('residue'),'0x06');
assert.equal(value('target'),'0x06');
assert.equal(value('judge'),'Accept · 32 clocks');
assert.match(value('rxstep'),/Q0 = 1.*15-clock/);
const first=value('log');
assert.equal(value('state'),'0x1F → 0x1B');
press('fault');
assert.equal(value('reply'),'Silent');
assert.equal(value('crc'),'0x11 ×');
assert.equal(value('residue'),'0x00');
assert.equal(value('judge'),'WAIT fault · no pulse');
assert.match(nodes.readout.innerHTML,/bit bad/);
assert.equal(value('state'),'0x1F → 0x0F');
assert.match(value('reason'),/inverts one clock/);
press('recover');
assert.equal(value('reply'),'NAK');
assert.equal(value('judge'),'Accept · 32 clocks');
assert.equal(value('log'),first);
press('other');
assert.equal(value('name'),'IN 113.4');
assert.equal(value('reply'),'Silent');
assert.equal(value('judge'),'Accept · 32 clocks');
press('long');
assert.equal(value('crc'),'0x70FE ✓');
assert.equal(value('residue'),'0xB001');
assert.equal(value('target'),'0xB001');
assert.equal(value('judge'),'Accept · 32 clocks');
assert.equal(value('pauses'),'12 cells');
assert.match(value('event'),/CRC holds/);
press('tail');
assert.match(value('event'),/CRC holds/);
press('next');
assert.match(value('phase'),/EOP/);
press('prev');
assert.match(value('phase'),/Stuff/);
let n=0;
for(const [i,line] of report.logs.entries()){
  nodes.choose.value=String(i);
  nodes.choose.onchange();
  const [wire,slots]=line.split(' ');
  const [accept,cmd,q0]=report.receive[i].split(' ');
  const widths=cmd.split(',');
  const width=report.packets[i].packet.kind==='IN'?5:16;
  assert.equal(value('judge'),accept==='1'?'Accept · 32 clocks':'WAIT fault · no pulse');
  assert.equal(nodes.readout.innerHTML.replace(/<[^>]*>/g,''),q0.slice(-17,-17+width));
  assert.equal(nodes.cursor.max,wire.length);
  assert.equal(nodes.trace.style.width,wire.length*25+'px');
  assert(!/NaN|undefined/.test(nodes.trace.innerHTML));
  nodes.trace.onclick({offsetX:0});
  assert(nodes.prev.disabled);
  assert.match(value('phase'),/SYNC/);
  let b=-16;
  for(let k=0;k<wire.length;k++){
    select(k+1);
    assert(value('phase').endsWith(['SE0','K','J'][wire[k]]));
    if(slots[k]==='0'){
      assert.match(value('event'),/CRC holds/);
      assert.match(value('rxstep'),/skips/);
    }else if(k<slots.length){
      if(b>=0){
        assert(value('rxstep').includes('Q0 = '+q0[b]));
        assert(value('rxstep').includes(' '+widths[b]+'-clock'));
      }
      b++;
    }
    assert(!/NaN|undefined/.test(value('state')+value('event')+value('reason')+value('rxstep')));
    n++;
  }
  assert(nodes.next.disabled);
  assert.equal(b,widths.length-17);
  assert.match(value('state'),/→ 0x0+$/);
  assert.equal(value('reply'),['Not armed','NAK','Silent','Silent'][report.packets[i].peer]);
}
for(const i of [0,1]){
  const line=report.receive[i];
  report.receive[i]=(line[0]==='1'?'0':'1')+line.slice(1);
  assert.throws(()=>build(report),/verdict/);
  report.receive[i]=line;
}
const clean=report.receive[0];
report.receive[0]=clean.slice(0,-17)+'1'+clean.slice(-16);
assert.throws(()=>build(report),/Q0/);
report.receive[0]=clean;
report.logs[0]=report.logs[0].replace('15,','6,');
assert.throws(()=>build(report),/command/);
console.log('PASS USB walkthrough,',report.logs.length,'captures,',n,'cells, fault, recovery and changed verdict, Q0 and pulse detection');
