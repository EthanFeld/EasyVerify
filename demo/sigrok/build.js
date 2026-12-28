'use strict';
// Pack one complete RTL run, in replay order. No filesystem paths, runtime
// dependencies, live API calls or regenerated waveforms in the artifact.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const read=file=>fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const load=file=>JSON.parse(read(file));
const local=name=>path.join(__dirname,name);

function collect(dir) {
  const traces=load(path.join(dir,'traces.json'));
  const decoded=load(path.join(dir,'decoded.json'));
  const sub=path.join(dir,'controls');
  const controls=new Map(fs.existsSync(sub)?collect(sub).map(c=>[c.id,c]):[]);
  assert(traces.length>0,'Empty RTL run');
  assert.deepEqual(traces.map(t=>t.id),decoded.map(r=>r.id),'Trace and result order differ');
  assert.equal(new Set(traces.map(t=>t.id)).size,traces.length,'Duplicate decoder ID');
  return traces.map((t,i)=>{
    const {id,stack,map,rate,cycles,edges,label,hardware}=t;
    const r=decoded[i];
    assert(/^[a-z0-9_]+$/.test(id)&&stack.at(-1)===id&&label,'Invalid decoder ID or stack');
    assert(r.ok&&r.hit.length&&r.events.length,id+' has no passing decode');
    const hit=r.events.findIndex(e=>e.length===4&&e.every((x,k)=>x===r.hit[0][k]));
    assert(hit>=0,id+' match missing from annotations');
    assert(r.events.every(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=a&&b<=cycles),
      id+' requires timed annotation ranges');
    assert(rate>0&&Number.isSafeInteger(cycles)&&cycles>0&&edges[0][0]===0);
    assert(map.some(n=>n!==null)&&map.every(n=>n===null||(Number.isInteger(n)&&n>=0&&n<4)));
    assert(edges.every(([at,v],j)=>Number.isSafeInteger(at)&&at<cycles&&
      (!j||at>edges[j-1][0])&&Number.isInteger(v)&&v>=0&&v<=15),id+' invalid pad transitions');
    assert(hardware.length);
    const images=hardware.map(({words,rows,lanes},index)=>{
      const stem=path.join(dir,id+'-'+index);
      assert(Number.isInteger(words)&&words>0&&words<=64&&Number.isInteger(rows)&&rows>=0&&
        rows<=64&&(lanes===1||lanes===2),id+' invalid hardware counts');
      const source=read(stem+'.ev'),listing=read(stem+'.lst');
      assert(source.trim()&&listing.trimEnd().split('\n').length===words,id+' listing length mismatch');
      const data=[];
      if (rows) for (const suffix of ['.rows.hex','.second.hex'].slice(0,lanes)) {
        const values=read(stem+suffix).trim().split(/\s+/);
        assert(values.length===rows&&values.every(v=>/^[a-fA-F0-9]{2}$/.test(v)),
          id+suffix+' row count or encoding mismatch');
        data.push(values);
      }
      return {words,rows,lanes,source,listing,data};
    });
    const alternate=controls.get(id);
    if(alternate){
      const old=r.events.find(e=>new RegExp(alternate.forbid[0],'i').test(e[3]));
      assert(old,id+' original field is missing');
      alternate.label='One byte changed. The original annotation was “'+old[3].trim()+'”.';
      assert.notDeepEqual(alternate.edges,edges,id+' control did not change the waveform');
    }
    return {id,stack,map,rate,cycles,edges,label,images,hit,events:r.events,
      expect:t.expect,options:t.options||{},required:t.required||[],forbid:t.forbid||[],alternate};
  });
}
function bundle(cases) {
  const payload=JSON.stringify(cases).replaceAll('<','\\u003c');
  return read(local('page.html')).replace('/*APPLICATION*/',()=>read(local('app.js')))
    .replace('<!--CASES-->',()=>payload);
}
function main(args) {
  if (args.length!==2||args[0]!=='--from'||!args[1])
    throw Error('Usage: node demo/sigrok/build.js --from out/sigrok/run-XXXXXX');
  const cases=collect(path.resolve(args[1]));
  const html=bundle(cases);
  fs.writeFileSync(local('index.html'),html);
  console.log('demo/sigrok/index.html',cases.length,'decoders,',Buffer.byteLength(html),'bytes');
}
if (require.main===module) main(process.argv.slice(2));
module.exports={collect,bundle};
