'use strict';
// Build and verification share the checks. The latter supplies a reader for
// the actual binary files. Neither mode trusts a cached success flag.
const {createHash}=require('node:crypto');
const {assemble,listing,hex}=require('../lib/isa');
const {check}=require('../lib/check');
const {quickCheck}=require('../lib/quick');
const {analyze}=require('./analyze');
const {simulate,vcd}=require('./simulate');
const {pack,unpack,bytes,decoded,devicePacket}=require('./codec');

function requireThat(ok,why) { if (!ok) throw Error(why); }
function fields(obj,where,allowed) {
  requireThat(obj && typeof obj==='object' && !Array.isArray(obj),where+' must be an object');
  for (const key of Object.keys(obj))
    requireThat(allowed.includes(key),'Unknown field '+where+'.'+key);
}
function context(label,fn) {
  try { return fn(); } catch(e) { throw Error(label+' — '+e.message,{cause:e}); }
}
function digest(text) { return createHash('sha256').update(text).digest('hex'); }
const laneName=i=>i?'B':'A';
const json=x=>JSON.stringify(x,null,2)+'\n';
function scenario(spec,i,images,tx,lanes,clockHz,files,traces) {
  fields(spec,'scenarios['+i+']',['name','links','inputs','expect','limit']);
  const name=spec.name;
  requireThat(typeof name==='string' && name.trim().length && name.length<=128,'Expected a scenario name of 1..128 characters');
  const {links,inputs,limit,expect}=spec;
  if (expect!==undefined) requireThat(Array.isArray(expect) && expect.length===images.length,
    'expect needs one result per lane');
  const run=simulate({images,tx,links,inputs,limit});
  const errors=[];
  const results=run.lanes.map((r,j)=>{
    const {rx,...state}=r, actual=decoded(rx,lanes[j].rx), label='lane '+laneName(j);
    const target=expect===undefined ? {} : expect[j];
    fields(target,label+' expectation',['rx','fault']);
    if (expect!==undefined) {
      bytes(target.rx,label+' expected RX',true);
      const wanted=target.rx.toLowerCase();
      if (wanted!==actual) {
        let pos=0;
        while (pos<wanted.length && wanted.slice(pos,pos+2)===actual.slice(pos,pos+2)) pos+=2;
        const byte=s=>s.slice(pos,pos+2)||'end';
        errors.push(label+' row '+pos/2+' expected '+byte(wanted)+', received '+byte(actual));
      }
    }
    const fault=target.fault===undefined ? false : target.fault;
    requireThat(typeof fault==='boolean',label+' fault must be a boolean');
    if (fault!==r.fault) errors.push(label+' row '+r.row+' PC '+r.pc+
      (r.fault?' timed out after '+r.cycles+' clocks':' completed instead of timing out'));
    return {...state,raw:Buffer.from(rx).toString('hex'),decoded:actual};
  });
  const file=run.traceTruncated ? null : 'scenario-'+(i+1)+'.vcd';
  if (file) files[file]=vcd(run,clockHz);
  traces.push(run.trace);
  return {name,cycles:run.cycles,lanes:results,expected:expect??null,errors,
    events:run.trace.length,traceTruncated:run.traceTruncated,vcd:file};
}

function buildDevice(project,sourceFor,write,files,traces) {
  const {clockHz,lanes,scenarios=[{name:'Default'}]}=project;
  requireThat(Array.isArray(lanes) && [1,2].includes(lanes.length),'Expected one or two lanes');
  requireThat(Array.isArray(scenarios) && scenarios.length>0,'Expected one or more scenarios');
  const images=[], tx=[], config=[];
  const programs=Array.from(lanes,(lane,i)=>context('Lane '+laneName(i),()=>{
    fields(lane,'lanes['+i+']',['source','tx','rx']);
    const {source,rx='raw'}=lane;
    requireThat(typeof source==='string' && source.endsWith('.ev'),'Expected a .ev source path');
    requireThat(['raw','reverse8'].includes(rx),'rx must be raw or reverse8');
    tx.push(bytes(lane.tx,'tx'));
    config.push({...lane,rx});
    const text=sourceFor(source);
    requireThat(typeof text==='string','Missing source '+source);
    return context(source,()=>{
      const input=assemble(text);
      const words=write(laneName(i),()=>require('../ev').compact(text).words);
      const analysis=analyze(words,{paired:lanes.length===2,lane:i,clockHz});
      const proof=check(input,words);
      quickCheck(input,words);
      images.push(words);
      return {source,sourceHash:digest(text),expanded:input.length,analysis,proof,
        tx:lane.tx.toLowerCase(),rx,listing:listing(words).trimEnd().split('\n')};
    });
  }));
  const cases=Array.from(scenarios,(spec,i)=>context('Scenario '+(i+1),()=>
    scenario(spec,i,images,tx,config,clockHz,files,traces)));
  const errors=cases.flatMap(s=>s.errors.map(e=>s.name+' — '+e));
  // A wrong expectation still produces a debuggable trace. Only a clean
  // result gets a transferable device packet.
  if (!errors.length) files['device.json']=json(devicePacket(images,config,clockHz));
  return {kind:'device',rows:tx[0].length,programs,scenarios:cases,errors};
}

function buildCluster(spec,write,files) {
  fields(spec,'cluster',['protocol','depth','rows','timing','deadline']);
  const {protocol,depth,rows=64,timing={},deadline}=spec;
  requireThat(Number.isInteger(rows) && rows>=1 && rows<=64,'rows must be 1..64');
  fields(timing,'cluster.timing',['minDelay','maxDelay','skew','margin']);
  require('../cluster/proof').budget(timing);
  const quorum=protocol==='quorum';
  const route=['grant','prefix','prefix-or','prefix-and','prefix-xnor'].includes(protocol);
  requireThat(quorum || route || ['ready','and','or','xor'].includes(protocol) ||
    (typeof protocol==='string' && /^lut-[a-f0-9]+$/.test(protocol)),'Unknown cluster protocol');
  requireThat(Number.isInteger(depth) && depth>=1 && depth<=(quorum?40:32),
    'depth must be 1..'+(quorum?40:32));
  requireThat(!quorum || rows===64,'Quorum firmware uses 64 rows');
  const {compile}=quorum ? require('../cluster/quorum/program') :
    route ? require('../cluster/route/program') : require('../cluster/program');
  const {prove}=quorum ? require('../cluster/quorum/proof') :
    route ? require('../cluster/route/proof') : require('../cluster/proof');
  const tree=quorum ? compile(depth) : compile(depth,protocol,timing);
  const images=tree.images.map((words,h)=>{
    files['h'+h+'.ev']=tree.sources[h];
    return write('h'+h,()=>words);
  });
  const input={depth,op:protocol,images};
  const proof=quorum ? prove(input,timing,{deadline}) : prove(input,timing,rows,{deadline});
  // The contracts also accept different but valid implementations. Keep
  // published project files tied to this compiler's selected binaries.
  for (const [h,words] of images.entries())
    requireThat(pack(words).equals(pack(tree.images[h])),'h'+h+'.bin differs from the generated image');
  let trial=null;
  if (quorum) {
    const {pairs,distinctTargets,maxSubtrees}=require('../cluster/quorum/trial').trial(proof);
    trial={singleVoteVetoes:pairs.length,distinctTargets,maxSubtrees,firstPair:pairs[0]};
  }
  return {kind:'cluster',protocol,proof,trial,errors:[]};
}

// Pure in-memory entry point for build tools. The reader callbacks are
// deliberately explicit so a project cannot request a compiler plug-in.
function evaluate(project,sourceFor,readBinary) {
  const cluster=project?.cluster!==undefined;
  fields(project,'project',cluster?['format','clockHz','cluster']:['format','clockHz','lanes','scenarios']);
  requireThat(project.format==='easyverify-project-v1','Expected easyverify-project-v1');
  const {clockHz}=project;
  requireThat(Number.isInteger(clockHz) && clockHz>0 && clockHz<=0xffffffff,'clockHz must be a positive uint32');
  const files={},traces=[];
  function write(name,make) {
    const file=name+'.bin';
    const image=context(file,()=>readBinary ? unpack(readBinary(file)) : make());
    files[file]=pack(image);
    files[name+'.hex']=image.map(hex).join('\n')+'\n';
    files[name+'.lst']=listing(image);
    return image;
  }
  const outcome=cluster ? buildCluster(project.cluster,write,files) :
    buildDevice(project,sourceFor,write,files,traces);
  const report={format:'easyverify-report-v1',ok:!outcome.errors.length,clockHz,
    projectHash:digest(JSON.stringify(project)),...outcome};
  files['report.json']=json(report);
  return {report,files,traces};
}
module.exports={evaluate};
