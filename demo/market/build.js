'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {build,report}=require('../../cluster/market');
const {scenario}=require('../../cluster/market/policy');
const {bounds}=require('../../cluster/market/formal/outcomes');
const {smoke}=require('./test');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n/g,'\n');

// Do not change a recording to match a narrative. Every round of every
// displayed RTL tape must agree with the flat sorting/settlement model.
function validate(result,limits){
  const expected=report(build(),scenario());
  expected.witnesses={
    pivot:scenario(limits.bots[2].minPnl.tape),
    maker:scenario(limits.bots[3].minPnl.tape),
    quiet:scenario(limits.minTrades.tape),
    busy:scenario(limits.maxTrades.tape)
  };
  assert.deepEqual(result,expected,'unexpected RTL recording or firmware revision');
  assert.equal(limits.rounds,64);
  assert.equal(limits.tapes,String(8n**64n));
  assert.equal(limits.bots.length,result.bots.length);
  for(const rows of [result.rounds,...Object.values(result.witnesses)]){
    let holdings=result.bots.map(b=>b.initial),cash=result.bots.map(()=>result.initialCash),mid=result.initialMid;
    for(const row of rows){
      assert.deepEqual(row.before,holdings);
      for(const [i,b] of result.bots.entries()){
        assert.equal(b.name,limits.bots[i].name);
        const quantity=Number(row.buyer===i)-Number(row.seller===i);
        assert.equal(row.after[i],holdings[i]+quantity);
        assert.equal(row.cash[i],cash[i]-quantity*(row.price??0));
        const opening=cash[i]+holdings[i]*mid-result.initialCash-b.initial*result.initialMid;
        const inventory=holdings[i]*(row.mid-mid);
        const improvement=quantity*(row.mid-(row.price??0));
        assert.equal(row.pnl[i],opening+inventory+improvement,'P&L attribution');
        assert(row.cash[i]>=limits.bots[i].minCash.value);
      }
      holdings=row.after;
      cash=row.cash;
      mid=row.mid;
    }
  }
}

function page(result,limits){
  validate(result,limits);
  const controls=JSON.parse(read('../../cluster/market/faults.json'));
  const capture=JSON.stringify({...result,bounds:limits,controls}).replaceAll('<','\\u003c');
  const app=read('app.js').replace('/* POLICY */',()=>read('../../cluster/market/policy.js'));
  assert(!app.includes('</script>'));
  return read('page.html').replace('@@CAPTURE@@',()=>capture).replace('/* MARKET */',()=>app);
}
if(require.main===module){
  const args=process.argv.slice(2);
  assert(args.length===0||args.length===1&&args[0]==='--check','usage: node demo/market/build.js [--check]');
  const result=JSON.parse(read('../../cluster/market/results.json'));
  const limits=JSON.parse(read('../../cluster/market/formal/bounds.json'));
  assert.deepEqual(limits,bounds(),'outdated market proof');
  const html=page(result,limits);
  smoke(html);
  const bad=structuredClone(result);
  bad.witnesses.maker[29].pnl[3]++;
  assert.throws(()=>validate(bad,limits),/unexpected RTL recording/);
  if(args.includes('--check'))assert(read('index.html')===html,'rebuild demo/market/index.html');
  else fs.writeFileSync(path.join(__dirname,'index.html'),html);
  console.log('PASS market viewer matches recorded trades, balances and all 42 exact bounds');
}
module.exports={page,validate};
