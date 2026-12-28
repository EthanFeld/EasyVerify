'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {work,run,root}=require('../../cluster/fabric/tools');
const {compact,emit}=require('../../ev');
const {waveform,literal,planes,oneWire}=require('./wire');
const {createHash}=require('node:crypto');
const {location,verify}=require('./fetch');
const {strengthen,controls}=require('./oracles');
const write=(file,data)=>fs.writeFileSync(file,data);
const dump=data=>JSON.stringify(data,null,2)+'\n';
function compile(c){
  if(c.bus==='onewire')return [oneWire(c)];
  const source=literal(c.runs);
  if(source.trim().split('\n').length<=512){
    try{
      return [{source,program:compact(source),rows:[],mask:15,tail:1}];
    }catch(e){if(!e.message.startsWith('compacted program exceeds'))throw e;}
  }
  return planes(c);
}
function replay(dir,c,image,idx){
  const {source,rows,second,mask,pins,tail}=image;
  const {words}=image.program||compact(source);
  assert(rows.length<=64&&words.length<=64);
  const stem=path.join(dir,c.id+'-'+idx);
  write(stem+'.ev',source);
  emit(stem,words);
  const bytes=fs.readFileSync(stem+'.bin');
  assert.equal(bytes.length,words.length*4);
  const hex=words.map((_,i)=>bytes.readUInt32LE(4*i).toString(16).padStart(8,'0')).join('\n')+'\n';
  assert.equal(hex,fs.readFileSync(stem+'.hex','utf8'));
  write(path.join(dir,'firmware.hex'),hex);
  for(const [file,data] of Object.entries({rows,second}))if(data){
    const payload=data.map(b=>b.toString(16).padStart(2,'0')).join('\n')+'\n';
    write(stem+'.'+file+'.hex',payload);
    write(path.join(dir,file+'.hex'),payload);
  }
  const log=run(dir,'vvp','pads.vvp','+half='+Math.round(5e11/c.rate),
    '+words='+words.length,'+rows='+rows.length,'+tx=0','+limit=1900000',...(second?['+pair']:[]));
  write(stem+'.log',log);
  const end=/END (\d+) 0/.exec(log);
  if(!end)throw Error('incomplete execution or fault');
  const edges=[];
  for(const [,t,hex] of log.matchAll(/^D (\d+) ([0-9a-f]+)/gmi)){
    const x=parseInt(hex,16);
    assert.equal(x>>4,mask,'unexpected output enables');
    const value=pins?pins.reduce((v,p,i)=>v|((x>>(i*2)&1)<<p),0):x&15;
    edges.push([+t,value]);
  }
  assert.equal(edges[0][0],0);
  return {edges,cycles:+end[1],words:words.length,rows:rows.length,lanes:second?2:1,tail,
    digest:createHash('sha256').update(JSON.stringify([source,hex,rows,second])).digest('hex')};
}
function trace(dir,c){
  const chips=compile(c).map((image,i)=>replay(dir,c,image,i));
  const cycles=chips[0].cycles, edges=[];
  const changes=chips.flatMap((chip,i)=>{
    assert.equal(chip.cycles,cycles);
    return chip.edges.map(([t,v])=>[t,i,v]);
  }).sort(([a],[b])=>a-b);
  const state=[];
  for(const [t,i,v] of changes){
    state[i]=v;
    if(edges.at(-1)?.[0]===t)edges.pop();
    edges.push([t,state.reduce((a,b)=>a|b,0)]);
  }
  let t=0;
  const expected=c.runs.map(([n,v])=>{ t+=n;return [t-n,v]; });
  const mask=c.map.reduce((m,p)=>p===null?m:m|1<<p,0);
  const project=es=>es.map(([a,b])=>[a,b&mask]).filter((e,i,all)=>!i||all[i-1][1]!==e[1]);
  assert.deepEqual(project(edges),project(expected),'pad transition mismatch');
  for(const chip of chips)assert.equal(cycles,t+chip.tail,'incorrect final hold');
  const {id,stack,options,expect,map,rate,label,bus}=c;
  assert(id===stack.at(-1)&&expect&&label);
  return {id,stack,options,expect,required:c.required||[],forbid:c.forbid||[],map,rate,cycles,edges,label,bus,hardware:chips.map(
    ({words,rows,lanes,tail,digest})=>({words,rows,lanes,tail,digest}))};
}
function main(args){
  const dir=work('sigrok');
  const decoders=path.join(dir,'decoders');
  verify(location(),decoders);
  const python=process.env.PYTHON||(process.platform==='win32'&&fs.existsSync('C:/oss-cad-suite/oss-cad-suite/lib/python3.exe')?
    'C:/oss-cad-suite/oss-cad-suite/lib/python3.exe':'python3');
  const groups=['spi','i2c','uart','onewire','raw','parallel','misc','base'];
  const chosen=args.includes('--group')?args[args.indexOf('--group')+1].split(','):groups;
  const cases=chosen.flatMap(name=>{
    assert(groups.includes(name),'unknown group');
    return require('./'+name)();
  }).map(strengthen);
  assert.equal(new Set(cases.map(c=>c.id)).size,cases.length,'duplicate decoder');
  const result=suite(dir,cases,python,decoders,args);
  const changed=cases.flatMap(controls);
  let variants=[];
  if(changed.length){
    const folder=path.join(dir,'controls');
    fs.mkdirSync(folder);
    console.log('Checking changed transactions separately');
    variants=suite(folder,changed,python,decoders,args);
  }
  if(args.includes('--save')||args.includes('--check')){
    assert(!args.includes('--group')&&!args.includes('--native')&&result.length>=80);
    const file=path.join(__dirname,'results.json');
    const controlsFile=path.join(__dirname,'controls.json');
    const checks=variants.map(({id,match,traceHash})=>({id,match,traceHash}));
    if(args.includes('--save')){
      write(file,dump(result));
      write(controlsFile,dump(checks));
    }
    if(args.includes('--check')){
      assert.deepEqual(JSON.parse(fs.readFileSync(file)),result);
      assert.deepEqual(JSON.parse(fs.readFileSync(controlsFile)),checks);
      console.log(run(root,process.execPath,'demo/sigrok/smoke.js','--from',dir).trim());
    }
  }
  return dir;
}
function suite(dir,cases,python,decoders,args){
  run(dir,'iverilog','-g2012','-s','pads','-o','pads.vvp',...['src/ev_core.v','src/tt_um_easyverify.v',
    'challenge/pads.v'].map(f=>path.join(root,f)));
  write(path.join(dir,'pins.txt'),'-1 0\n');
  const traces=[];
  for(const c of cases){
    try{traces.push(trace(dir,waveform(c)));}
    catch(e){console.error(c.id,e.message.slice(0,350));if(args.includes('--debug'))throw e;}
  }
  write(path.join(dir,'traces.json'),dump(traces));
  run(dir,python,'-B',path.join(__dirname,'decode.py'),decoders,'traces.json','decoded.json',
    ...(args.includes('--native')?['--native']:[]));
  const rows=JSON.parse(fs.readFileSync(path.join(dir,'decoded.json')));
  const result=[];
  for(const [i,r] of rows.entries()){
    const {id,label,bus,stack,rate,cycles,hardware}=traces[i];
    assert.equal(id,r.id);
    if(!r.ok)console.error('FAIL',id,r.error||JSON.stringify(r.events.slice(-10)).slice(-500));
    else {
      console.log('PASS',id,r.hit[0][3]);
      const traceHash=createHash('sha256').update(JSON.stringify(traces[i])).digest('hex');
      result.push({id,label,bus,stack,rate,cycles,hardware,traceHash,match:r.hit[0]});
    }
  }
  console.log(result.length+' / '+cases.length+' decoder IDs matched. '+result.filter(r=>r.hardware.length===1).length+' single-chip.');
  assert.equal(result.length,cases.length);
  assert(result.every(r=>r.hardware.length===1),'each trace must fit one EasyVerify chip');
  if(args.includes('--prove'))require('../../formal/translation/prove').main(['--batch',dir]);
  return result;
}
if(require.main===module)main(process.argv.slice(2));
module.exports={compile,trace,main};
