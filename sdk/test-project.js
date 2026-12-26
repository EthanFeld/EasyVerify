'use strict';
// End-to-end SDK and process tests. All writes are isolated from the source
// tree and from the output of any previous invocation.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {crc32}=require('node:zlib');
const sdk=require('./index');

const out=path.join(__dirname,'..','out');
fs.mkdirSync(out,{recursive:true});
const root=fs.mkdtempSync(path.join(out,'test-project-'));
const cli=path.join(__dirname,'..','ev.js');
const read=(dir,name)=>fs.readFileSync(path.join(dir,name));
const json=(dir,name)=>JSON.parse(read(dir,name));
const config='easyverify.json';
const save=(dir,project)=>fs.writeFileSync(path.join(dir,config),JSON.stringify(project,null,2)+'\n');

// Check the actual bytes and also modification timestamps. Backdate the
// files so a verifier writing identical content cannot pass by accident.
function snapshot(dir,backdate=false) {
  return fs.readdirSync(dir).sort().map(name=>{
    const file=path.join(dir,name);
    if (backdate) fs.utimesSync(file,1000000000,1000000000);
    return [name,read(dir,name),fs.statSync(file,{bigint:true}).mtimeNs];
  });
}
function unchanged(dir,fn) {
  const before=snapshot(dir,true), result=fn();
  assert.deepEqual(snapshot(dir),before);
  return result;
}
function run(cwd,args,status=0) {
  // Execute with Node alone. Doctor should still succeed if optional HDL
  // and Python tools are absent. No PATH lookup is needed for process.execPath.
  const env={...process.env};
  for (const key of Object.keys(env)) if (key.toLowerCase()==='path') env[key]=root;
  const r=spawnSync(process.execPath,[cli,...args],{
    cwd,env,encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:4*1024*1024
  });
  if (r.error) throw r.error;
  assert.equal(r.status,status,args.join(' ')+'\n'+r.stderr+r.stdout.slice(0,400));
  return r.stdout;
}
function command(cwd,args,ok=true) {
  const result=JSON.parse(run(cwd,[...args,'--json'],ok?0:1));
  assert.equal(result.ok,ok);
  return result;
}

const sparse=Array(2);
sparse[1]=0xc0000000;
assert.throws(()=>sdk.pack(sparse));
for (const n of [0,3,7,260]) assert.throws(()=>sdk.unpack(Buffer.alloc(n)));
const bytes=Buffer.from('01004000000000c0','hex');
assert.deepEqual(sdk.unpack(bytes),[0x400001,0xc0000000]);
assert.deepEqual(sdk.pack(sdk.unpack(bytes)),bytes);
const {project,files}=sdk.starter('spi');
const evaluate=p=>sdk.evaluate(p,key=>files[key]);
const original=evaluate(project);
assert.equal(original.report.ok,true);
assert.equal(original.report.scenarios[0].lanes[0].decoded,'a55a00ff');
assert.equal(original.report.scenarios[1].lanes[0].decoded,'00000000');
assert.equal(original.report.scenarios[0].cycles,460);
assert.deepEqual(sdk.evaluate(project,name=>files[name],name=>original.files[name]),original);
for (const patch of [
  {format:'other'}, {unknown:1}, {clockHz:0}, {clockHz:1.5}, {clockHz:2**32},
  {lanes:[]}, {lanes:[{...project.lanes[0],source:'missing.ev'}]},
  ...[{tx:''},{tx:'x0'},{tx:'0'},{tx:'aa'.repeat(65)},{rx:'reverse16'},{extra:1}]
    .map(change=>({lanes:[{...project.lanes[0],...change}]})),
  {scenarios:[]}, {scenarios:Array(1)}, {lanes:Array(1)}, {scenarios:[{name:'bad',expect:[]}]},
  {scenarios:[{name:'bad',expect:[{rx:'00',fault:1}]}]},
  {scenarios:[{name:'bad',unexpected:true}]}, {scenarios:[{name:'too short',limit:1}]}
]) assert.throws(()=>evaluate({...project,...patch}));
const quorum=sdk.starter('quorum').project;
for (const patch of [{depth:0},{depth:41},{rows:1},{deadline:52817},
  {protocol:'unknown'},{timing:{maxDelay:6}},{timing:{typo:1}}])
  assert.throws(()=>sdk.evaluate({...quorum,cluster:{...quorum.cluster,...patch}}));
assert.throws(()=>evaluate({...project,cluster:quorum.cluster}));
assert.throws(()=>sdk.starter('missing'));
console.log('PASS packed words, in-memory SPI replay, malformed projects and quorum timing limits');

const builds={};
for (const name of ['uart','spi','quorum','grant','prefix','ready']) {
  assert(sdk.templates.includes(name));
  const dir=sdk.initProject(path.join(root,name),name);
  const source=json(dir,config);
  assert.throws(()=>sdk.initProject(dir,name));
  assert.deepEqual(json(dir,config),source);
  assert.throws(()=>sdk.verifyProject(dir));
  const first=sdk.runProject(dir);
  const {report,directory}=first;
  builds[name]={dir,directory};
  assert.equal(report.ok,true);
  assert.deepEqual(json(directory,'report.json'),JSON.parse(JSON.stringify(report)));
  assert(read(directory,'index.html').length>0);
  const manifest=json(directory,'manifest.json');
  assert.deepEqual(manifest.files.slice().sort(),fs.readdirSync(directory).filter(f=>f!=='manifest.json').sort());
  if (source.lanes) {
    assert.equal(report.kind,'device');
    const packet=json(directory,'device.json');
    assert.equal(packet.format,'easyverify-device-v1');
    assert.equal(packet.clockHz,source.clockHz);
    assert.equal(packet.lanes.length,source.lanes.length);
    const fields=[packet.format,packet.clockHz];
    for (const [i,lane] of packet.lanes.entries()) {
      const stem=i?'B':'A';
      const words=sdk.readImage(path.join(directory,stem+'.bin'));
      assert.deepEqual(words,sdk.readImage(path.join(directory,stem+'.hex')));
      assert.deepEqual(words,sdk.readImage(path.join(dir,source.lanes[i].source)));
      assert.equal(lane.image,read(directory,stem+'.bin').toString('hex'));
      assert.equal(lane.tx,source.lanes[i].tx);
      assert.equal(lane.rx,source.lanes[i].rx);
      fields.push(lane.image,lane.tx,lane.rx);
    }
    assert.equal(packet.crc32,crc32(fields.join('\n')+'\n').toString(16).padStart(8,'0'));
    for (const s of report.scenarios) {
      assert.deepEqual(s.errors,[]);
      assert(s.events>0 && !s.traceTruncated);
      assert(read(directory,s.vcd).length>0);
    }
    if (name==='uart') {
      const [loopback,disconnected]=report.scenarios;
      assert.equal(loopback.lanes[1].decoded,Buffer.from('EasyVerify\x00\xff','latin1').toString('hex'));
      assert.notEqual(loopback.lanes[1].raw,loopback.lanes[1].decoded);
      assert.deepEqual(disconnected.lanes.map(l=>l.fault),[false,true]);
      assert.equal(disconnected.lanes[1].row,0);
      assert.equal(disconnected.lanes[1].raw,'');
    }
  } else {
    assert.equal(report.kind,'cluster');
    assert.equal(report.protocol,name);
    assert.equal(report.proof.rows,source.cluster.rows);
    assert(!fs.existsSync(path.join(directory,'device.json')));
    const p=report.proof;
    assert.equal(manifest.files.filter(f=>f.endsWith('.bin')).length,p.rolesChecked);
    if (name==='quorum') {
      assert.deepEqual([p.nodes,p.rolesChecked,p.localCases,p.linksChecked],[5497558138879,42,336,83]);
      assert.equal(report.trial.singleVoteVetoes,32);
      assert.equal(report.trial.firstPair.before.grants,2**41);
      assert.equal(report.trial.firstPair.after.grants,0);
    } else assert.equal(p.nodes,127);
  }
  const contents=()=>snapshot(directory).map(([file,data])=>[file,data]);
  const before=contents();
  assert.deepEqual(sdk.runProject(dir),first);
  assert.deepEqual(contents(),before);
  assert.deepEqual(unchanged(directory,()=>sdk.verifyProject(dir)),first);
}
console.log('PASS six templates, deterministic rebuild, read-only verification, packets and traces');

function tamper(name,file,edit) {
  const {dir,directory}=builds[name];
  const target=path.join(directory,file);
  const bytes=fs.readFileSync(target);
  try {
    fs.writeFileSync(target,edit(Buffer.from(bytes)));
    unchanged(directory,()=>assert.throws(()=>sdk.verifyProject(dir)));
  } finally {
    fs.writeFileSync(target,bytes);
  }
}
tamper('uart','A.bin',b=>{b[0]^=1;return b;});
tamper('uart','B.bin',b=>b.subarray(1));
tamper('spi','device.json',b=>JSON.stringify({...JSON.parse(b),lanes:[]}));
tamper('spi','report.json',b=>JSON.stringify({...JSON.parse(b),rows:123}));
tamper('spi','manifest.json',b=>JSON.stringify({...JSON.parse(b),files:[]}));
tamper('spi','scenario-1.vcd',b=>b.subarray(1));
tamper('spi','index.html',b=>b.subarray(1));
tamper('quorum','h41.bin',b=>{b[4*17+3]^=16;return b;});
const {dir,directory}=builds.spi;
const file=path.join(dir,project.lanes[0].source);
const originalSource=fs.readFileSync(file);
fs.appendFileSync(file,'\n; Equivalent firmware, updated source\n');
unchanged(directory,()=>assert.throws(()=>sdk.verifyProject(dir)));
fs.writeFileSync(file,originalSource);
assert(sdk.verifyProject(dir).report.ok);
fs.writeFileSync(path.join(directory,'my-notes.txt'),'preserve this');
unchanged(directory,()=>{
  assert.throws(()=>sdk.verifyProject(dir));
  assert.throws(()=>sdk.runProject(dir));
});
console.log('PASS verification detects binary, report, packet, source and trace changes without rewriting');

const cwd=path.join(root,'CLI with spaces');
const init=command(root,['init',cwd,'--template','spi']);
assert.equal(init.template,'spi');
assert.equal(init.directory,cwd);
command(root,['init',cwd],false);
const built=command(cwd,['run']);
assert.deepEqual(command(root,['verify',cwd]),built);
const tx=path.join(builds.uart.dir,'tx.ev');
for (const file of [tx,...['A.bin','A.hex'].map(x=>path.join(builds.uart.directory,x))]) {
  const info=command(cwd,['inspect',file,'--lane','B','--clock-hz','20000000']);
  assert.equal(info.analysis.clockHz,20000000);
  assert.deepEqual(info.analysis.pins.drive,[2]);
  assert.equal(info.analysis.timing.halt.minCycles,5732);
}
command(cwd,['inspect',tx,'--lane','C'],false);
command(cwd,['inspect',tx,'--clock-hz','0'],false);
command(cwd,['inspect','spi.ev','--lane','B'],false);
const doctor=command(cwd,['doctor']);
assert.equal(doctor.node,process.version);
assert(Array.isArray(doctor.optional));
const cluster=command(root,['verify',builds.quorum.dir]);
assert.equal(cluster.report.proof.nodes,5497558138879);
assert.equal(cluster.report.trial.singleVoteVetoes,32);

const bad=json(cwd,config);
bad.scenarios[0].expect[0].rx='a55a00fe';
save(cwd,bad);
const failed=command(root,['run',cwd],false);
assert(!failed.report.ok && failed.report.errors.length);
assert.equal(failed.directory,built.directory);
assert(!fs.existsSync(path.join(failed.directory,'device.json')));
assert(!json(failed.directory,'manifest.json').files.includes('device.json'));
assert.equal(json(failed.directory,'report.json').ok,false);
assert(read(failed.directory,failed.report.scenarios[0].vcd).length>0);
assert.deepEqual(unchanged(failed.directory,()=>command(cwd,['verify'],false)),failed);
save(cwd,project);
assert.deepEqual(command(cwd,['run']),built);
fs.appendFileSync(path.join(built.directory,'A.bin'),Buffer.from([0]));
unchanged(built.directory,()=>assert(command(cwd,['verify'],false).error));

fs.writeFileSync(path.join(cwd,config),'{');
assert(command(cwd,['run'],false).error);
fs.writeFileSync(path.join(root,'outside.ev'),originalSource);
save(cwd,{...project,lanes:[{...project.lanes[0],source:'../outside.ev'}]});
assert(command(cwd,['run'],false).error);
console.log('PASS JSON CLI, inspect, doctor, failed assertion removes old packet, invalid project inputs');

for (const op of ['build','compact']) {
  run(cwd,[op,'spi.ev',op]);
  run(cwd,['check','spi.ev',op+'.hex']);
  run(cwd,['quick','spi.ev',op+'.hex']);
  assert.deepEqual(sdk.readImage(path.join(cwd,op+'.bin')),sdk.readImage(path.join(cwd,op+'.hex')));
}
run(cwd,['tune',path.join(__dirname,'../examples/spi-window.json'),'tuned']);
const tuned=fs.readdirSync(cwd).filter(file=>/^tuned-\d+w\.bin$/.test(file));
assert(tuned.length>0);
for (const file of tuned) {
  const image=sdk.readImage(path.join(cwd,file));
  assert.equal(file,'tuned-'+image.length+'w.bin');
}
console.log('PASS original compiler and checker commands');
