#!/usr/bin/env node
'use strict';
// Minimal inputs from the same IHP revision as results/cmos5l.json.
// Only this explicit command contacts the network. Simulation works offline.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {root} = require('../../../cluster/fabric/tools');

const revision = 'e73adb4045731ddec21634146d536380057f6a26';
const cache = path.join(root,'out','chain-pdk');
const hashes = {
  'verilog/sg13cmos5l_udp.v':'5491a3edf7468792b5222e7abe057e0583a407c01b2086d4fd44a55b6cf88055',
  'verilog/sg13cmos5l_stdcell.v':'485945f1b167daa68354548f46c95bdbff7d931516fc5b4edd47f2e2cd555735',
  'lib/sg13cmos5l_stdcell_typ_1p20V_25C.lib':'34163f3e7de9f854afac57332ba06f1739b78e7ac35660a8a5ddd39c570124ad'
};
const sha256 = data => createHash('sha256').update(data).digest('hex');

async function download(name,request) {
  const url = 'https://raw.githubusercontent.com/IHP-GmbH/IHP-Open-PDK/'+revision+
    '/ihp-sg13cmos5l/libs.ref/sg13cmos5l_stdcell/'+name;
  for(let attempt=0; ;attempt++) {
    const response = await request(url,{signal:AbortSignal.timeout(60000)});
    if(response.ok)return Buffer.from(await response.arrayBuffer());
    if(attempt===2||![429,502,503,504].includes(response.status))
      throw Error(url+' returned HTTP '+response.status);
    await response.body?.cancel();
    await new Promise(resolve=>setTimeout(resolve,1000*2**attempt));
  }
}

async function install(dest=cache,request=fetch) {
  for (const [name,expected] of Object.entries(hashes)) {
    const target = path.join(dest,name);
    const exists = fs.existsSync(target);
    const data = exists ? fs.readFileSync(target) : await download(name,request);
    if (sha256(data)!==expected) throw Error('IHP SHA-256 mismatch for '+name);
    if (!exists) {
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.writeFileSync(target,data,{flag:'wx'});
    }
  }
}

if (require.main===module) install().then(() => {
  console.log('Verified IHP CMOS5L inputs at '+revision+' in '+cache);
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
module.exports = {cache,hashes,revision,sha256,install};
