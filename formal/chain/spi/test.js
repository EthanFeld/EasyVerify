'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {root,work}=require('../../../cluster/fabric/tools');
const {prove}=require('./index');

const dir=work('spi-contract');
const source=fs.readFileSync(path.join(root,'protocols/target/spi-target-mode0.ev'),'utf8');
const contract={bits:8,mode:0,msbFirst:true,clockHz:60000000,
  pins:{miso:0,sclk:1,cs:2,mosi:3},
  halfMin:12,halfMax:32,idleMin:8,idleMax:65536,tailMin:6,tailMax:32,stallLimit:256};
function check(name,src,options={}){
  const scratch=path.join(dir,name);
  fs.mkdirSync(scratch);
  return prove(scratch,src,{...contract,...options});
}
function reject(name,src,expected){
  assert.notEqual(src,source,'missed mutation site');
  assert.throws(()=>check(name,src),err=>{
    assert(err.counterexample,'missing counterexample for '+name);
    assert(expected(err.counterexample),JSON.stringify(err.counterexample));
    return true;
  });
  console.log('PASS rejected',name);
}
const a=check('normal',source);
const bits=[0,1,2,3,4,5,6,7];
const scenarioNames=['transfer',...bits.flatMap(i=>['no-rise-'+i,'no-fall-'+i]),
  'no-deselect',...bits.map(i=>'early-deselect-'+i)];
assert.deepEqual(a,{scenarios:26,scenarioNames,stalls:17,earlyDeselect:8,
  witnesses:52,queries:26,bytePairs:65536,sourceInstructions:54});
const shorter=source.replaceAll(' 256',' 128');
assert.deepEqual(check('shorter',shorter,{stallLimit:128}),a);
// Exercise last-clock hits on all falling edges and later rising edges.
// The pin experiment uses additional setup margin.
const minimum={idleMin:2,halfMin:5,halfMax:5,tailMin:3,tailMax:4,stallLimit:3};
assert.deepEqual(check('minimum',source.replaceAll(' 256',' 3'),minimum),a);
console.log('PASS default, shortened and minimum deadlines');
reject('sample-cs',source.replace('msb 1 p3','msb 1 p2'),
  x=>x.scheduleOK&&x.scenario==='transfer'&&x.expectedRx===x.mosi&&x.actualRx===0&&x.mosi!==0);
reject('wrong-order',source.replace('step 1 0 1 msb','step 1 0 1 lsb'),
  x=>x.scheduleOK&&x.actualPad!==x.expectedPad);
reject('no-release',source.replace('step 1 0 0','step 1 1 1'),
  x=>x.scheduleOK&&x.actualPad===2&&x.expectedPad===0);
reject('late-timeout',source.replace('wait 1 0 256','wait 1 0 257'),
  x=>x.scheduleOK&&x.scenario==='no-fall-0'&&x.actualStop===x.expectedStop+1);
reject('short-deadline',shorter,
  x=>x.scheduleOK&&x.scenario==='no-rise-0'&&x.actualStop===x.expectedStop-128);
// A two-clock select check after sampling has no effect on any legal
// exchange or stalled edge. It delays release only on this exact abort.
const expanded=source.replace(/\.times 8\r?\n([\s\S]+?)\.end/,(_,body)=>body.repeat(8));
for(const i of bits){
  let sample=0;
  const late=expanded.replace(/(msb 1 p3\s+wait 2 0 )1/g,(_,prefix)=>prefix+(sample++===i?2:1));
  assert.equal(sample,8);
  const name='late-deselect-'+i;
  reject(name,late,x=>{
    const rise=x.idle+x['low'+i]+bits.slice(0,i).reduce((t,j)=>t+x['low'+j]+x['high'+j],0);
    return x.scenario==='early-deselect-'+i&&x.scheduleOK&&x.samplesOK&&x.statusOK&&
      x.actualRx===x.expectedRx&&x.expectedRx===(x.mosi>>(7-i))&&
      x.expectedStop===rise+2&&x.actualStop===rise+3;
  });
  // Check all solver answers, including cases after the first failure.
  const all=fs.readFileSync(path.join(dir,name,'spi.answers'),'utf8').trim().split(/\s+/);
  assert.deepEqual(all,scenarioNames.flatMap(s=>['sat','sat',s==='early-deselect-'+i?'sat':'unsat']));
}
// Success on the shortest schedule alone would miss this problem.
// The gap between selection and the first rising edge may be 32 clocks.
reject('uncovered-schedule',source.replace('wait 1 1 256','wait 1 1 20'),
  x=>!x.scheduleOK&&x.scenario==='transfer');
assert.throws(()=>check('empty',source,{halfMax:11}),/half period/);
assert.throws(()=>check('idle',source,{idleMin:1}),/select window/);
assert.throws(()=>check('tail',source,{tailMin:2}),/deselect window/);
assert.throws(()=>check('deadline',source,{...minimum,halfMax:6}),/stall deadline/);
assert.throws(()=>check('wrong-mode',source,{mode:1}),/mode 0/);
console.log('PASS rejected inconsistent timing and unsupported SPI mode');
