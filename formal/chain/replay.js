'use strict';
// Fast check of the published evidence. Recreate wire and translation
// queries, check the saved pin recordings and solve the archived AIG.
// No synthesis, RTL theorem generation or new simulations on this path.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {root}=require('../../cluster/fabric/tools');
const {compact,emit}=require('../../ev');
const {sha256}=require('./gates/fetch');
const {solveAig}=require('./gates/equivalence');
const {plan,monitor}=require('./bench/controller');
const spec=require('./spec'),translation=require('../translation/prove');
const viewer=require('./viewer');

function expand(changes,cycles){
  const rows=[];
  for(const [i,record] of changes.entries()){
    const end=changes[i+1]?.[0]??cycles;
    assert.equal(record.length,viewer.keys.length);
    assert.equal(record[0],rows.length);
    assert(Number.isInteger(end)&&end>rows.length&&end<=cycles,'invalid waveform interval');
    for(let t=record[0];t<end;t++)
      rows.push(Object.fromEntries(viewer.keys.map((k,j)=>[k,j?record[j]:t])));
  }
  assert.equal(rows.length,cycles);
  return rows;
}

function replay(){
  const start=Date.now();
  const base=path.join(root,'out/chain');
  fs.mkdirSync(base,{recursive:true});
  const dir=fs.mkdtempSync(path.join(base,'replay-'));
  const ref=require('./results.json');
  const c=spec.contract(),source=spec.generate(c);
  assert.deepEqual(c,ref.contract);
  assert.equal(source,ref.source);
  for(const name of ['ev_core.v','tt_um_easyverify.v'])
    assert.equal(sha256(fs.readFileSync(path.join(root,'src',name))),ref.rtlHashes[name],'RTL changed');
  const protocol=require('./spi').prove(dir,source,c);
  assert.deepEqual(protocol,ref.protocol);
  const stem=path.join(dir,'program');
  emit(stem,compact(source).words);
  const bytes=fs.readFileSync(stem+'.bin');
  const image={name:'program.ev',source,bytes};
  translation.models(dir);
  const queries=translation.solve(dir,[image]);
  assert.deepEqual(image.summary,ref.proof.images[0]);
  assert.equal(queries,ref.proof.queries);
  assert.equal(fs.readFileSync(stem+'.lst','utf8'),ref.listing);

  // Parse JSON only. No archived JavaScript executes as part of the check.
  const html=fs.readFileSync(viewer.page,'utf8');
  const raw=html.match(/<script type="application\/json" id="evidence">([^<]+)<\/script>/);
  assert(raw,'missing walkthrough data');
  const {rtl,gates,...report}=JSON.parse(raw[1]);
  assert.deepEqual(report,ref);
  const {cycles,cases}=ref.replay;
  const a=expand(rtl,cycles),b=expand(gates,cycles);
  const schedule=plan(bytes,c);
  assert.deepEqual(monitor(a,schedule,c),cases);
  assert.deepEqual(monitor(b,schedule,c),cases);
  require('./bench').compare({trace:a,cases},{trace:b,cases});
  viewer.check(ref,a,b);

  const eq=ref.netlist.equivalence;
  assert.equal(eq.netlistSha256,ref.netlist.netlistSha256);
  assert.equal(sha256(require('./gates').frozenBytes()),eq.netlistSha256,'archive and proof differ');
  fs.copyFileSync(path.join(__dirname,'gates/joint.aig'),path.join(dir,'joint.aig'));
  const solved=solveAig(dir,eq);
  return {ok:true,dir,mode:'recorded',scenarios:protocol.scenarios,intervals:image.summary.obligations,
    cycles,firmwareSha256:image.summary.binaryHash,...solved,elapsedMs:Date.now()-start};
}
module.exports={expand,replay};
