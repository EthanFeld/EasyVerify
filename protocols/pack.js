
'use strict';
// Produce deterministic loader images. For a check-only build set --check.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {compact}=require('../ev'),{split,hex,listing}=require('../lib/isa');
const {compile}=require('./i2c/build');
const output=path.join(__dirname,'images');
const check=process.argv.includes('--check');
if(!check)fs.mkdirSync(output,{recursive:true});
function store(name,data){
  const target=path.join(output,name);
  if(check)assert.deepEqual(fs.readFileSync(target),Buffer.from(data),name);
  else fs.writeFileSync(target,data);
}
const manifest=[];
for(const family of ['serial','i2c','flex','target']){
  for(const file of fs.readdirSync(path.join(__dirname,family)).filter(f=>f.endsWith('.ev')).sort()){
    const text=fs.readFileSync(path.join(__dirname,family,file),'utf8');
    const words=family==='i2c'?compile(text):compact(text).words;
    split(words);
    assert(words.length<=64);
    const pairable=words.every(w=>(w>>>30)===0?!(w&0x03000000)&&(w>>>16&7)<=2:
      (w>>>30)===3||!(w&0x20000000));
    const image=Buffer.alloc(words.length*4);
    words.forEach((w,i)=>image.writeUInt32LE(w,i*4));
    const base=file.slice(0,-3);
    store(base+'.bin',image);
    store(base+'.hex',words.map(hex).join('\n')+'\n');
    store(base+'.lst',listing(words));
    manifest.push({source:family+'/'+file,image:base+'.bin',words:words.length,pairable});
  }
}
assert.equal(new Set(manifest.map(r=>r.image)).size,manifest.length);
assert.equal(manifest.length,17);
store('manifest.json',JSON.stringify(manifest,null,2)+'\n');
console.table(manifest);
