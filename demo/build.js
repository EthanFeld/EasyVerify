'use strict';
// Run from any working directory. Only Node standard library is needed.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname,'..');
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const examples = Object.fromEntries(fs.readdirSync(path.join(root,'examples')).sort()
  .filter(name=>name.endsWith('.ev')).map(name=>[name.slice(0,-3),read('examples/'+name)]));
const tasks = require('../trial/private/corpus').map(({id,name,description,source})=>({id,name,description,source}));
const protocols = {};
for (const folder of ['serial','flex']) {
  const dir = 'protocols/'+folder+'/';
  for (const file of fs.readdirSync(path.join(root,dir)).sort()) {
    if (file.endsWith('.ev')) protocols[file.slice(0,-3)] = read(dir+file);
  }
}
const bundle = ["'use strict';", "const modules=Object.create(null);",
  "const require=name=>modules[name];"];
for(const name of ['isa','check','optimizer','sim','tune','quick','reschedule']){
  bundle.push('(function(module){',read('lib/'+name+'.js'),
    "modules['./"+name+"']=module.exports;})({exports:{}});");
}
bundle.push('const examples='+JSON.stringify(examples)+';',
  'const protocols='+JSON.stringify(protocols)+';',
  'const tasks='+JSON.stringify(tasks)+';',
  'const defaultContract='+JSON.stringify(JSON.parse(read('examples/spi-window.json')))+';',
  read('demo/app.js'));
const script = bundle.join('\n').replace(/<\/script/ig,'<\\/script');
const html = read('demo/page.html').replace('<!-- BUNDLE -->',()=>'<script>\n'+script+'\n</script>');
fs.writeFileSync(path.join(__dirname,'EasyVerify.html'),html,'utf8');
console.log('Built offline demo with '+tasks.length+' tasks, '+Object.keys(examples).length+
  ' examples and '+Object.keys(protocols).length+' protocol programs.');
