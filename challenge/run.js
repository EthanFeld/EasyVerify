'use strict';
const path=require('node:path'), fs=require('node:fs'), os=require('node:os');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {draw,freeze}=require('./draw');
const {program}=require('./programs');
const {verify,peer}=require('./monitors');
const {compact,emit}=require('../ev');
const {check}=require('../lib/check');
const {hex}=require('../lib/isa');

const root=path.resolve(__dirname,'..');
const runID='51756246359';
function compile(cwd,sources) {
  const args=['-g2012','-s','pads','-o','pads.vvp',...sources,path.join(__dirname,'pads.v')];
  execFileSync('iverilog',args,{cwd,windowsHide:true,timeout:120000});
}
function replay(cwd,{words,rows=[],hz=60e6,tx=0,levels,limit=100000}) {
  assert(words.length>0 && words.length<=64 && rows.length<=64);
  const write=(file,data)=>fs.writeFileSync(path.join(cwd,file),data.join('\n')+'\n');
  write('firmware.hex',words.map(hex));
  write('rows.hex',rows.map(x=>x.toString(16)));
  write('pins.txt',levels.map(([i,v])=>i+' '+v));
  const raw=execFileSync('vvp',['pads.vvp','+words='+words.length,'+rows='+rows.length,
    '+tx='+tx,'+limit='+limit,'+half='+Math.round(5e11/hz)],
    {cwd,encoding:'utf8',windowsHide:true,timeout:180000});
  let fault,previous,changes=0;
  const d=[],rx=[];
  for(const line of raw.split(/\r?\n/)) {
    const [key,a,b]=line.split(' ');
    if(key==='D'||key==='END') {
      assert(+a>=d.length && +a<=limit);
      while(d.length<+a) d.push(previous);
      if(key==='D') { previous=parseInt(b,16); changes++; }
      else fault=Number(b);
    } else if(key==='RX') rx.push(parseInt(a,16));
  }
  assert(d.length && changes && Number.isInteger(fault));
  assert.equal(rx.length,rows.length+1);
  return {d,rx,fault,changes};
}
function test(cwd,save) {
  const results=[];
  for(const name of draw(runID)) {
    const p=program(name);
    const {input,words,proof}=compact(p.source);
    const params={...p,words,levels:peer(name)};
    const r=replay(cwd,params);
    const decoded=verify(name,r);
    // Flip one live field of a real loaded image. Prefer a timing defect.
    // Receiver mutants remove a sample or read the wrong wire. HX711 inverts its ready level.
    const changed=words.slice();
    const bit=name==='microwire'?18:['ps2','pdm'].includes(name)?16:name==='hx711'?26:0;
    const i=changed.findIndex(w=>w>>>30===0 && (name!=='onewire' || (w&0x400000)) && ((bit!==16 && bit!==18) || (w&0x70000)));
    assert(i>=0);
    changed[i]=(changed[i]^(1<<bit))>>>0;
    assert.throws(()=>check(input,changed),/equivalence failed/);
    const mutant=replay(cwd,{...params,words:changed});
    assert.throws(()=>verify(name,mutant),assert.AssertionError,name+' mutant escaped');
    let timeout=false;
    if(['onewire','ps2','hx711'].includes(name)) {
      const bad=replay(cwd,{...params,levels:peer(name,true)});
      assert.equal(bad.fault,1); assert.equal(bad.d.at(-1),0);
      timeout=true;
    }
    // Also preserve the mutation that passed the nominal 1-Wire bench:
    // shortening the initial qualification loop is masked by WAIT for release.
    if(name==='onewire') {
      const early=words.slice(); early[1]^=1;
      assert.throws(()=>check(input,early),/equivalence failed/);
      const nominal=replay(cwd,{...params,words:early});
      assert.deepEqual(nominal,r);
      const levels=peer(name); levels[2][0]=40+28792;
      const clean=replay(cwd,{...params,levels});
      const escaped=replay(cwd,{...params,levels,words:early});
      assert.equal(clean.fault,1); assert.equal(clean.d.at(-1),0);
      assert.equal(escaped.fault,0); assert(escaped.d.includes(0x10));
      console.log('PASS 1-Wire early qualification escaped nominal test, exposed at 28,792 ticks');
    }
    const item={name,hz:p.hz,sourceWords:input.length,words:words.length,
      rows:p.rows.length,records:proof.records,ticks:r.d.length,decoded,
      rejected:{word:i,bit},timeout};
    results.push(item);
    console.log('PASS',name,input.length+' -> '+words.length,'words,',r.d.length,'ticks,',decoded);
    if(save) {
      const stem=path.join(root,'out','draw',name);
      emit(stem,words);
      fs.writeFileSync(stem+'.ev',p.source);
      fs.writeFileSync(stem+'.rows',Buffer.from(p.rows));
    }
  }
  return {freeze,runID,results};
}
if(require.main===module) {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'easyverify-challenge-'));
  try {
    const flags=process.argv.slice(2);
    const routed=flags[0]==='--routed';
    if (routed) {
      assert.equal(flags.length,3);
      compile(tmp,require('./routed')(flags[1],flags[2]));
      flags.length=0;
    } else {
      compile(tmp,['ev_core.v','tt_um_easyverify.v'].map(x=>path.join(root,'src',x)));
    }
    assert(flags.every(x=>['--save','--emit'].includes(x)));
    const report=test(tmp,flags.includes('--emit'));
    const file=path.join(__dirname,'results.json');
    if(flags.includes('--save')) fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
    else assert.deepEqual(report,JSON.parse(fs.readFileSync(file,'utf8')));
    console.log('PASS',report.results.length,'tasks and rejected firmware mutations,',
      report.results.filter(x=>x.timeout).length,'peer faults');
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
}
module.exports={compile,replay,test};
