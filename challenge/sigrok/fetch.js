'use strict';
// Pin both the upstream revision and the actual files Python will execute.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {run,root}=require('../../cluster/fabric/tools');
const {commit,files}=require('./lock.json');
const upstream='https://github.com/sigrokproject/libsigrokdecode.git';
function location(){
  if(process.env.SIGROK_PD)return path.resolve(process.env.SIGROK_PD);
  const local=path.join(root,'out/sigrok-decoders');
  return fs.existsSync(local)?local:path.join(root,'out/libsigrokdecode/decoders');
}
function verify(dir,snapshot){
  assert(fs.existsSync(dir),'Run node challenge/sigrok/fetch.js first or set SIGROK_PD to the pinned decoders directory');
  const actual=[];
  function walk(folder){
    for(const item of fs.readdirSync(folder,{withFileTypes:true})){
      const filename=path.join(folder,item.name);
      assert(!item.isSymbolicLink(),'unexpected symlink '+filename);
      if(item.isDirectory())walk(filename);
      else if(item.name.endsWith('.py'))actual.push(path.relative(dir,filename).split(path.sep).join('/'));
    }
  }
  walk(dir);
  assert.deepEqual(actual.sort(),Object.keys(files).sort(),'unexpected upstream Python file set');
  // The viewer also records ancillary annotations. Execute just the locked
  // modules so optional files such as edid/pnpids.txt cannot change them.
  if(snapshot)fs.mkdirSync(snapshot);
  for(const [file,id] of Object.entries(files)){
    const bytes=fs.readFileSync(path.join(dir,file));
    const hash=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    assert.equal(hash,id,'upstream blob mismatch '+file+' (use a clean LF checkout)');
    if(snapshot){
      const target=path.join(snapshot,file);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.writeFileSync(target,bytes,{flag:'wx'});
    }
  }
  console.log('Verified',actual.length,'libsigrokdecode files at',commit);
}
if(require.main===module){
  const dir=location();
  if(!fs.existsSync(dir)&&!process.env.SIGROK_PD){
    const parent=path.dirname(dir);
    fs.mkdirSync(parent,{recursive:true});
    assert.equal(fs.readdirSync(parent).length,0,'use a fresh checkout directory');
    run(parent,'git','init','-q');
    run(parent,'git','fetch','--depth=1',upstream,commit);
    run(parent,'git','-c','core.autocrlf=false','checkout','-q','--detach',commit);
  }
  verify(dir);
}
module.exports={location,verify};
