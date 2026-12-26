'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {initProject,runProject}=require('./index');
const out=path.resolve(__dirname,'../out');
fs.mkdirSync(out,{recursive:true});
const root=fs.mkdtempSync(path.join(out,'viewer-'));

// Exercise generated reports, including event handlers, without a network
// connection, browser dependency or hard-coded launcher paths.
class Element {
  constructor() {
    this.children=[];
    this.classList={toggle:(name,on)=>this[name]=on};
    this.value='';
  }
  append(child) {
    if (!this.children.length && child.tag==='option') this.value=child.value;
    this.children.push(child);
  }
  replaceChildren() { this.children=[]; this.value=''; }
  setAttribute(name,value) { this[name]=value; }
  focus() {}
}
function display(dir) {
  const {directory}=runProject(dir);
  const html=fs.readFileSync(path.join(directory,'index.html'),'utf8');
  const fields=Object.fromEntries([...html.matchAll(/ id="([a-zA-Z]+)"/g)].map(m=>[m[1],new Element()]));
  fields.data.textContent=html.split('id="data">')[1].split('</script>')[0];
  const scripts=html.match(/<script>[\s\S]*?<\/script>/g);
  assert.equal(scripts.length,1);
  const script=scripts[0].slice(8,-9);
  const document={getElementById:id=>fields[id],createElement:tag=>Object.assign(new Element(),{tag})};
  // A select initially points to the first inserted option.
  for (const name of ['scenarios','window']) {
    const el=fields[name];
    Object.defineProperty(el,'value',{get(){return this.selection??this.children[0]?.value??'';},
      set(v){this.selection=v===''?undefined:v;}});
    el.append=function(child){this.children.push(child);};
  }
  vm.runInNewContext(script,{document},{timeout:5000});
  return fields;
}
function select(el,v) { el.value=String(v); el.onchange(); }
const uart=initProject(path.join(root,'uart'),'uart');
const u=display(uart);
assert.equal(u.states.children.length,2);
u.next.onclick();
assert(+u.cursor.value>0);
u.prev.onclick();
assert.equal(+u.cursor.value,0);
select(u.window,11);
assert.equal(u.cursor.min,11*5732);
select(u.scenarios,1);
assert.equal(u.fault.hidden,false);
u.fault.onclick();
assert.equal(+u.cursor.value,65536);
assert.match(u.states.children[1].children[0].textContent,/timed out/);
const spi=initProject(path.join(root,'spi'),'spi');
const config=path.join(spi,'easyverify.json');
const spec=JSON.parse(fs.readFileSync(config));
spec.scenarios[0].name='</script><script>throw Error()</script>';
spec.scenarios[0].expect[0].rx='a55a00fe';
fs.writeFileSync(config,JSON.stringify(spec));
const failed=display(spi);
assert.equal(failed.status.textContent,'Failed');
assert.equal(failed.wrong.hidden,false);
failed.wrong.onclick();
assert.equal(+failed.cursor.value,459);
assert.match(failed.errors.children[0].textContent,/row 3/);
const cluster=display(initProject(path.join(root,'tree'),'quorum'));
assert.equal(cluster.levels.children.length,42);
select(cluster.height,41);
assert.equal(cluster.levels.children[41].active,true);
assert.match(cluster.timings.textContent,/408, 409/);
cluster.levels.children[0].children[0].children[0].onclick();
assert.equal(cluster.levels.children[0].active,true);
console.log('PASS offline report, trace navigation, row zoom, timeout, wrong byte and all 42 cluster heights');
