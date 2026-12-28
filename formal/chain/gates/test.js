'use strict';
// Exercise the downloader offline with the original, pinned PDK files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {root,work} = require('../../../cluster/fabric/tools');
const {cellDir,prepare,frozenRoute} = require('./index');
const {install,hashes,revision,sha256} = require('./fetch');

async function test() {
  const source = cellDir(process.argv[2] || process.env.CELLS);
  const dir = work('chain-gates-test');
  const cells = path.join(dir,'libs.ref/sg13cmos5l_stdcell');
  const prefix = 'https://raw.githubusercontent.com/IHP-GmbH/IHP-Open-PDK/'+revision+
    '/ihp-sg13cmos5l/libs.ref/sg13cmos5l_stdcell/';
  const requests = [];
  await install(cells,async url => {
    assert(url.startsWith(prefix));
    const name = url.slice(prefix.length);
    requests.push(name);
    return new Response(fs.readFileSync(path.join(source,name)));
  });
  assert.deepEqual(requests,Object.keys(hashes));
  for (const [file,digest] of Object.entries(hashes))
    assert.equal(sha256(fs.readFileSync(path.join(cells,file))),digest);
  await install(cells,()=>assert.fail('re-fetched a verified input'));
  console.log('PASS all three pinned IHP inputs, cache verification and reuse');

  let attempts=0;
  await install(path.join(dir,'retry'),async url=>{
    if(!attempts++)return new Response(null,{status:503});
    return new Response(fs.readFileSync(path.join(source,url.slice(prefix.length))));
  });
  assert.equal(attempts,Object.keys(hashes).length+1);
  console.log('PASS retried a temporary IHP download failure and verified every byte');

  const bad = path.join(dir,'bad');
  await assert.rejects(install(bad,async ()=>new Response('changed')),/SHA-256 mismatch/);
  assert(!fs.existsSync(bad),'persisted an unverified input');
  await assert.rejects(install(bad,async ()=>new Response(null,{status:404})),/HTTP 404/);
  const lib = path.join(cells,'lib/sg13cmos5l_stdcell_typ_1p20V_25C.lib');
  fs.appendFileSync(lib,'changed');
  await assert.rejects(install(cells,()=>assert.fail('replaced a modified file')),/SHA-256 mismatch/);
  console.log('PASS rejected corrupted downloads, missing files and modified cache');

  // A valid digest of the wrong kind of file still must not allow RTL as gates.
  const netlist = path.join(root,'src/tt_um_easyverify.v');
  const options = {cells:path.dirname(cells),netlist,netlistSha256:frozenRoute};
  assert.throws(()=>prepare(dir,options),/netlist SHA-256 mismatch/);
  options.netlistSha256 = sha256(fs.readFileSync(netlist));
  options.cells = path.join(cells,'verilog');
  assert.throws(()=>prepare(dir,options),/structural CMOS5L netlist/);
  console.log('PASS rejected a wrong route digest and behavioral RTL as gates');
  const archive=prepare(dir,{cells:source,routed:true});
  assert.equal(archive.netlistSha256,frozenRoute);
  assert.equal(archive.kind,'routed');
  assert.equal(archive.cellCount,99827);
  assert.throws(()=>prepare(dir,{cells:source,netlist,routed:true}),/Choose/);
  console.log('PASS archived layout bound to frozen source and configuration');
}

test().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
