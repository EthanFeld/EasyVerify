'use strict';
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {tasks}=require('../../challenge/blind/spec');
const root=path.resolve(__dirname,'../../fpga/tang20k/blind');
const file=fs.readFileSync(path.join(root,'EVB-20261226204909898.json'));
assert.equal(createHash('sha256').update(file).digest('hex'),
  'bbd37a38f1bb33d98cbf1e79df4138ec84b85a5e0ab772613d823ac28c1eae89');
const log=JSON.parse(file);
const bundle=fs.readFileSync(path.join(root,'vectors-browser.js'),'utf8');
const vectors=JSON.parse(bundle.slice(bundle.indexOf('const vectors=')+14,bundle.lastIndexOf(';')));
assert.equal(log.image,'EVB');
assert.equal(log.clockHz,60000000);
assert.deepEqual(log.errors,[]);
assert.equal(log.records.length,155);
const expanded=[];
const frames=log.records.map((row,i)=>{
  const id=Math.max(0,i-1);
  const raw=Buffer.from(row.raw,'hex');
  assert.equal(row.kind,i?'case':'ping');
  assert.equal(row.input,id);
  assert(row.ok);
  assert.deepEqual([...raw],vectors[id].expected);
  assert.equal(raw.subarray(0,3).toString(),'EVB');
  assert.equal(raw[3],id);
  assert.equal(raw.reduce((a,b)=>a^b,0),0);
  assert.equal(raw.length,10+3*raw[8]);
  const edges=[],ticks=raw.readUInt16LE(6);
  let last=-1;
  for(let j=9;j<raw.length-1;j+=3) {
    const t=raw.readUInt16LE(j),d=raw[j+2];
    assert(t>last && t<ticks && (last!==-1 || t===0));
    assert.equal((d&15)&~(d>>4),0);
    edges.push([t,d]);
    last=t;
  }
  const d=Array(ticks);
  for(const [t,v] of edges) d.fill(v,t);
  expanded[id]=d;
  return {id,rx:raw[5],fault:raw[4],ticks,edges};
}).slice(1);

const pairs=tasks.map((task,i)=>{
  const a=frames[4*i],b=frames[120+i];
  const x=vectors[a.id], y=vectors[b.id];
  assert.equal(task.id,x.name);assert.equal(x.name,y.name);
  const tx=x.txBytes, end=8+4*tx[4];
  const edits=[];
  for(let j=0;j<tx.length-1;j++) if(j!==3 && tx[j]!==y.txBytes[j]) {
    assert(j>=8 && j<end);
    const index=8*(j-8)+Math.log2(tx[j]^y.txBytes[j]);
    assert(Number.isInteger(index));
    edits.push(index);
  }
  assert.equal(edits.length,1);
  const word=edits[0]>>5,bit=edits[0]%32;
  const length=Math.max(a.ticks,b.ticks);
  const runs=[expanded[a.id],expanded[b.id]];
  const level=(d,p)=>d===undefined?'ended':d&(16<<p)?String((d>>p)&1):'Z';
  let diff=null, reason='',peer=null;
  for(let t=0;t<length;t++) if(runs[0][t]!==runs[1][t]) {
    diff=t;
    const changes=[];
    for(let p=0;p<4;p++) {
      const [u,v]=runs.map(d=>level(d[t],p));
      if(u!==v) changes.push('P'+p+' '+u+' → '+v);
    }
    reason=changes.join(', ');
    break;
  }
  assert.equal(diff===null,task.receive);
  if(task.receive) {
    assert.notEqual(a.rx,b.rx);
    assert.equal(tx.length,end+tx[6]*3+1);
    const events=[[0,tx[7]]];
    for(let k=end;k<tx.length-1;k+=3) {
      const t=tx[k]+256*tx[k+1];
      if(t<length) events.push([t,tx[k+2]]);
    }
    const mask=events.reduce((m,[,v])=>m|(v^tx[7]),0);
    peer={ticks:length,edges:events.map(([t,v])=>[t,(mask<<4)|(v&mask)])};
  }
  return {...task,a,b,diff,reason,word,bit,peer};
});
assert.equal(pairs.length,30);
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const html=read('page.html').replace('/* DATA */',()=> 'const pairs='+JSON.stringify(pairs)+';')
  .replace('/* APP */',()=>read('app.js'));
const nodes=new Map([...html.matchAll(/ id="(\w+)"/g)].map(m=>[m[1],{style:{},setAttribute(){}}]));
const get=id=>nodes.get(id);
const ctx=vm.createContext({document:{getElementById:get}});
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
const inspect=vm.runInContext('()=>({tick,lanes,value,pin,width})',ctx);
for(const [i,pair] of pairs.entries()) {
  get('task').value=String(i);get('task').onchange();
  const {tick,lanes,value}=inspect();
  assert.equal(tick,pair.diff??pair.a.ticks-1);
  assert(!get('graph').innerHTML.includes('NaN'));
  for(const lane of lanes.filter(l=>l.title!=='S')) {
    const drive=expanded[lane.id];
    for(let t=0;t<Math.max(pair.a.ticks,pair.b.ticks);t++) {
      const v=drive[t];
      assert.equal(value(lane,t),v===undefined?'–':v&(16<<lane.p)?v>>lane.p&1:'Z');
    }
  }
  get('zoom').onclick();get('slide').value='0';get('slide').oninput();
  assert.equal(inspect().tick,0);
  get('jump').onclick();assert.equal(inspect().tick,tick);
  get('full').onclick();assert.equal(inspect().width,Math.max(pair.a.ticks,pair.b.ticks));
}
if(process.argv.includes('--check')) assert.equal(read('index.html'),html);
else fs.writeFileSync(path.join(__dirname,'index.html'),html);
console.log('PASS 155 EVB records, 30 firmware pairs, all displayed drive ticks and cursor controls');
