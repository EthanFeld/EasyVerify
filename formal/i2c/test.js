'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const {vectors,check}=require('./bench');
const {extract}=require('./viewer');
const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');

function smoke(html){
  const nodes={};
  const document={getElementById:k=>nodes[k]||(nodes[k]={setAttribute(name,value){this[name]=value;}})};
  const script=html.match(/<script>([\s\S]+?)<\/script>/)[1];
  vm.runInNewContext(script,{document},{timeout:10000});
  assert.match(nodes.focus.textContent,/inclusive deadline/);
  nodes.go67.onclick();
  assert.match(nodes.focus.textContent,/one tick after the fault/);
  nodes.go68.onclick();
  assert.match(nodes.focus.textContent,/RUN #67 failed.*0x2E/);
  for(const f of vectors()){
    nodes.picker.value=String(f.id);
    nodes.picker.onchange();
    const s=nodes.events.innerHTML;
    const expected=f.busy?0:f.cut!==undefined?f.cut+1:f.nack?10:19;
    assert.equal((s.match(/<tr /g)||[]).length,expected);
    assert.doesNotMatch(s,/undefined|NaN/);
    assert.equal(nodes.focus.className==='fault',f.name!=='read');
  }
}

function verify(dir){
  const saved=read(path.join(__dirname,'index.html'));
  smoke(saved);
  if(!dir)return;
  const report=JSON.parse(read(path.join(dir,'report.json')));
  const csv=read(path.join(dir,'rtl/trace.csv'));
  const bytes=fs.readFileSync(path.join(dir,'program.bin'));
  assert.deepEqual(check(csv,bytes,vectors()),report.rtl);
  const fields={cycles:report.rtl.cycles,hash:report.rtl.hash,kind:'rtl',cases:extract(csv,report)};
  const template=read(path.join(__dirname,'template.html'));
  assert(saved===template.replace('%%DATA%%',JSON.stringify(fields)),'stale I2C walkthrough');
  if(report.netlist){
    assert(read(path.join(dir,'cells/trace.csv'))===csv,'different gate recording');
    fields.kind=report.netlist.kind;
  }
  const actual=read(path.join(dir,'index.html'));
  assert(actual===template.replace('%%DATA%%',JSON.stringify(fields)),'wrong run walkthrough');
  smoke(actual);
  // Change only the first data rise of the deliberate late edge.
  const rise=fields.cases.find(c=>c.late).slots[9].rise;
  const broken=csv.replace(new RegExp('\\n'+rise+',67,(\\d+),(\\d+),'),
    (_,host,pins)=>'\n'+rise+',67,'+host+','+(Number(pins)^2)+',');
  assert.throws(()=>check(broken,bytes,vectors()),new RegExp('pin mismatch at clock '+rise+', case 67'));
}

if(require.main===module){
  verify(process.argv[2]);
  console.log('PASS  68 I2C viewer cases'+(process.argv[2]?', pin replay and altered clock detection.':'.'));
}
module.exports={verify};
