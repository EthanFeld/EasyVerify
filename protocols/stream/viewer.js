'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {vectors,inspect}=require('./test');
const {inspectRx}=require('./receive-test');
const read=file=>fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const page=path.join(__dirname,'index.html');

// The exhaustive and short runs exercise the same programs in different
// orders. Validate the entire run, then retain the same directed examples.
function select(report){
  const {summary,packets,logs,receive}=report;
  assert.deepEqual(inspect(packets,logs),summary,'wrong capture summary');
  inspectRx(packets,logs,receive);
  const selected=vectors(false);
  const choices=new Map();
  for(const [i,p] of packets.entries()){
    const key=JSON.stringify(p);
    if(!choices.has(key))choices.set(key,[]);
    choices.get(key).push(i);
  }
  const indices=selected.map(p=>{
    const i=choices.get(JSON.stringify(p))?.shift();
    assert(i!==undefined,'missing directed capture '+JSON.stringify(p));
    return i;
  });
  const picked=indices.map(i=>logs[i]);
  return {summary:inspect(selected,picked),packets:selected,logs:picked,receive:indices.map(i=>receive[i])};
}
function build(report){
  const source=read(path.join(__dirname,'template.html'));
  assert.equal(source.split('%%REPORT%%').length,2);
  return source.replace('%%REPORT%%',()=>JSON.stringify(select(report)).replaceAll('<','\\u003c'));
}
if(require.main===module){
  const args=process.argv.slice(2),check=args[0]==='--check';
  if(check)args.shift();
  assert.equal(args.length,1,'Usage: node protocols/stream/viewer.js [--check] RUN_FOLDER');
  const report=JSON.parse(read(path.join(args[0],'report.json')));
  assert.deepEqual(read(path.join(args[0],'wire.txt')).trimEnd().split('\n'),report.logs,'wrong raw pin log');
  assert.deepEqual(read(path.join(args[0],'receive-wire.txt')).trimEnd().split('\n'),report.receive,'wrong RX pin log');
  const html=build(report);
  if(check)assert.equal(html===read(page),true,'outdated USB walkthrough');
  else fs.writeFileSync(page,html);
  console.log(check?'PASS offline USB walkthrough matches measured captures':'Wrote '+page);
}
module.exports={build,select};
