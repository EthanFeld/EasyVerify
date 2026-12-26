'use strict';
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {draw,freeze}=require('../draw');
const {compile,replay}=require('../run');
const {compact}=require('../../ev');
const {check}=require('../../lib/check');
const {tasks}=require('./spec');
const {vectors}=require('./vectors');
const {stimulus,verify,passive}=require('./oracle');
const root=path.resolve(__dirname,'../..');
const sha=data=>createHash('sha256').update(data).digest('hex');
const digest=name=>sha(fs.readFileSync(path.join(__dirname,name)));
const spec='9b38aa6dda1368bf34e1ecf51a85fac0f34421da864d6aac2850da5895745aa6';
const cases='f941637bdd65709f356d1d203dbc006e662b78b914f2abbf93ad16b1e0efc3b9';

function control(tmp,task,vector,params,input) {
  // Perturb exactly one packed instruction. TX: one cycle of duration.
  // RX: discard the final sample (also affects repeats of the instruction).
  const words=params.words.slice();
  const at=task.receive ? words.findLastIndex(w=>w>>>30===0 && (w&0x70000))
                         : words.findIndex(w=>w>>>30===0);
  assert(at>=0,'missing mutation site');
  const mask=task.receive ? words[at]&0x70000 : 1;
  words[at]=(words[at]^mask)>>>0;
  assert.throws(()=>check(input,words),/equivalence failed/,'translation checker missed mutation');
  const changed=replay(tmp,{...params,words});
  assert.throws(()=>verify(task,vector,changed),assert.AssertionError,'pin monitor missed mutation');
  return {at,mask};
}

function test(tmp,solve,task,group) {
  const {id,hz,receive}=task;
  assert.equal(id,group.id);
  const attempts=[];
  for(const [i,v] of group.cases.entries()){
    const log={x:v.x};
    try{
      const {source,rows=[],tx=0}=solve(id,receive?null:v.x);
      assert(Array.isArray(rows) && rows.length<=64 && (!receive||!rows.length));
      for(const b of [tx,...rows]) assert(Number.isInteger(b) && b>=0 && b<256);
      const {input,words}=compact(source);
      check(input,words);
      const params={hz,rows,tx,words,levels:stimulus(id,v)};
      const r=replay(tmp,params);
      Object.assign(log,{expanded:input.length,packed:words.length,rows:rows.length,ticks:r.d.length});
      verify(task,v,r);
      if(receive) log.rx=r.rx[0];
      log.nominal=true;
      if(i===0){
        log.rejected=control(tmp,task,v,params,input);
        if(passive.has(id)){
          const missing=replay(tmp,{...params,levels:[params.levels[0]]});
          assert.equal(missing.fault,1,'absent peer did not cause a timeout');
          assert(missing.d.every(x=>x===0),'drove during absent peer');
          assert(missing.d.length<=4105,'timeout too slow');
          log.silentPeerTicks=missing.d.length;
        }
      }
    }catch(e){
      log.error=String(e.message||e).split(/\r?\n/)[0].slice(0,140);
      console.error('FAIL',id,v.x,log.error);
    }
    attempts.push(log);
  }
  const passed=attempts.every(a=>!a.error);
  console.log(passed?'PASS':'FAIL',id,attempts.filter(a=>a.nominal).length+'/'+attempts.length);
  return {id,hz,receive,passed,attempts};
}

function audit(solve,sourceFile,netlist) {
  draw('51756246359'); // Verify the original chip and compiler hashes.
  assert.equal(digest('spec.js'),spec);
  assert.equal(sha(JSON.stringify(vectors)),cases);
  assert.equal(new Set(tasks.map(t=>t.id)).size,30);
  assert.equal(tasks.length,vectors.length);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ev-blind-'));
  try{
    compile(tmp,netlist || ['ev_core.v','tt_um_easyverify.v'].map(x=>path.join(root,'src',x)));
    const results=tasks.map((task,i)=>test(tmp,solve,task,vectors[i]));
    const attempts=results.flatMap(r=>r.attempts);
    const summary={
      tasks:results.length,
      passed:results.filter(t=>t.passed).length,
      nominal:attempts.filter(a=>a.nominal).length,
      heldOut:results.flatMap(t=>t.attempts.slice(1)).filter(a=>a.nominal).length,
      rejected:attempts.filter(a=>a.rejected).length,
      silentPeers:attempts.filter(a=>a.silentPeerTicks).length
    };
    return {freeze,spec,cases,oracle:digest('oracle.js'),firmware:digest(sourceFile),summary,results};
  }finally{ fs.rmSync(tmp,{recursive:true,force:true}); }
}

function main(args){
  const routed=args.length===3 && args[0]==='--routed';
  assert(routed || args.length===0 || (args.length===1 && ['--first','--save','--replay-first'].includes(args[0])),
    'usage: node challenge/blind/run.js [--first|--save|--replay-first|--routed NETLIST LIBS]');
  const first=args[0]==='--first', historical=args[0]==='--replay-first';
  const file=path.join(__dirname,first||historical?'first.json':'results.json');
  if(first) assert(!fs.existsSync(file),'preserve first hand-in');
  const firmware=historical && fs.existsSync(path.join(__dirname,'initial.js'))?'initial.js':'solutions.js';
  const netlist=routed && require('../routed')(args[1],args[2]);
  const report=audit(require('./'+firmware).solve,firmware,netlist);
  console.log(report.summary);
  if(first || args[0]==='--save'){
    fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:first?'wx':'w'});
  }else{
    assert.deepEqual(report,JSON.parse(fs.readFileSync(file,'utf8')));
  }
  if(report.summary.passed!==report.summary.tasks && !historical) process.exitCode=1;
}
if(require.main===module)main(process.argv.slice(2));
