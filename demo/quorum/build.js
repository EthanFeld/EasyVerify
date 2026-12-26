'use strict';
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n/g,'\n');
const parts={
  '../../lib/isa':'../../lib/isa.js',
  '../proof':'../../cluster/proof.js',
  program:'../../cluster/quorum/program.js',
  proof:'../../cluster/quorum/proof.js',
  trial:'../../cluster/quorum/trial.js'
};
let js=`'use strict';
const modules={'node:assert/strict':{
  equal(a,b,why){if (a!==b) throw Error(why||'comparison failed');},
  ok(cond){if (!cond) throw Error('trial assertion failed');}
}};
const require=name=>modules[name];
`;
for (const [name,file] of Object.entries(parts)) {
  js+='modules['+JSON.stringify(name)+']=(function(module){\n'+read(file)+
    '\nreturn module.exports;\n})({exports:{}});\n';
}
js+=read('app.js');
assert(!js.includes('</script>'));
const page=read('page.html').replace('/* BUNDLE */',()=>js);
const fields=Object.fromEntries([...page.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],
  {setAttribute(k,v){this[k]=v;},dataset:{},value:'40'}]));
vm.runInNewContext(js,{document:{getElementById:id=>fields[id]},performance});
for (let d=1;d<=40;d++) {
  fields.depth.value=String(d);
  fields.depth.oninput();
  for (const [button,grants,state] of [['healthy',2**(d+1),'Proved'],['loss',0,'Proved'],['bug',2**d,'Rejected']]) {
    fields[button].onclick();
    assert.equal(fields.grants.textContent,grants.toLocaleString('en-US'));
    assert(fields.verdict.textContent.startsWith(state));
    assert.equal(fields[button]['aria-pressed'],'true');
    assert.equal(fields.images.textContent,d+2);
    assert.equal(fields.links.textContent,2*d+3);
  }
}
if (process.argv.includes('--check')) assert.equal(read('index.html'),page,'rebuild the quorum demo');
else fs.writeFileSync(path.join(__dirname,'index.html'),page);
console.log('PASS offline quorum demo, 40 sizes and three scenarios');
