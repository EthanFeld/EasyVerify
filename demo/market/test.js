'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const {scenario}=require('../../cluster/market/policy');

function smoke(html){
  assert(!/<(?:script|link|img|iframe)\b[^>]*\s(?:src|href)=|\bfetch\(|\bXMLHttpRequest\b/i.test(html));
  assert(!html.includes('@@CAPTURE@@')&&!html.includes('/* POLICY */'));
  const fields={};
  for(const [,id] of html.matchAll(/\bid="([\w-]+)"/g)){
    fields[id]={setAttribute(k,v){this[k]=v;},getBoundingClientRect(){return {left:3,width:630};},
      focus(){},scrollIntoView(){}};
  }
  for(let i=0;i<8;i++)fields['bot'+i]={focus(){}};
  fields.capture.textContent=html.match(/id="capture">([^<]+)<\/script>/)[1];
  const data=JSON.parse(fields.capture.textContent);
  let autoplay;
  const context=vm.createContext({
    document:{getElementById:id=>fields[id]},
    setInterval(cb){autoplay=cb;return 1;},
    clearInterval(){autoplay=null;}
  });
  const js=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInContext(js,context,{timeout:10000});
  const text=id=>fields[id].textContent;
  const press=id=>fields[id].onclick();
  for(const [i,units,cash,samples] of [[0,4,'8,000','111'],[1,4,'8,000','101'],[2,3,'8,101','001'],[3,5,'7,899','111']]){
    press('f'+i);
    assert(fields.faultFacts.innerHTML.includes('>'+units+'</b>'));
    assert(fields.faultFacts.innerHTML.includes('>'+cash+'</b>'));
    assert(text('faultResult').includes(samples));
  }
  const click=(id,dataset)=>fields[id].onclick({target:{closest:()=>({dataset})}});
  const scrub=i=>{fields.round.value=String(i);fields.round.oninput();};
  const tape=key=>{fields.source.value=key;fields.source.onchange();};
  const sources=[...fields.source.innerHTML.matchAll(/value="(\w+)"/g)].map(m=>m[1]);
  assert.equal(sources.length,43);
  assert.equal(text('number'),'00');
  assert.equal(text('sourceTag'),'RTL replay');
  assert(fields.prev.disabled);
  press('next');assert.equal(text('number'),'01');
  press('prev');assert.equal(text('number'),'00');
  press('play');autoplay();assert.equal(text('number'),'01');
  press('play');assert.equal(autoplay,null);
  scrub(62);press('play');autoplay();assert.equal(autoplay,null);
  assert(fields.next.disabled);
  fields.plot.onclick({clientX:213});assert.equal(text('number'),'21');
  click('tape',{round:'1'});assert.equal(text('number'),'01');
  fields.jump.value='0';fields.jump.onchange();
  assert.equal(Number(text('number')),data.rounds.find(r=>r.t>1&&r.price!==null).t);
  press('proofLink');assert(fields.evidence.open);
  click('limits',{source:'4minPnl'});
  assert.match(text('name'),/Echo/);
  assert.equal(text('sourceTag'),'Policy model');
  assert.equal(text('number'),'63');

  let decisions=0;
  const measured={main:data.rounds,'2minPnl':data.witnesses.pivot,'3minPnl':data.witnesses.maker,
    quiet:data.witnesses.quiet,busy:data.witnesses.busy};
  for(const key of sources){
    tape(key);
    assert.equal(text('sourceTag'),measured[key]?'RTL replay':'Policy model');
    const bound=key==='main'?null:key==='quiet'?data.bounds.minTrades:key==='busy'?data.bounds.maxTrades:
      data.bounds.bots[+key[0]][key.slice(1)];
    const rows=measured[key]??scenario(bound.tape);
    const observed=JSON.parse(vm.runInContext('JSON.stringify(rounds)',context));
    assert.deepEqual(observed,rows,'wrong replay '+key);
    if(bound){
      const i=+key[0];
      const result=key.endsWith('Pnl')?rows.at(-1).pnl[i]:key.endsWith('Cash')?
        rows[Number(text('number'))].cash[i]:key.endsWith('Fills')?
          rows.filter(r=>r.buyer===i||r.seller===i).length:rows.filter(r=>r.price!==null).length;
      assert.equal(result,bound.value,'selected witness fails to attain bound '+key);
    }
    if(!measured[key])continue;
    for(const r of rows){
      scrub(r.t);
      assert.equal(Number(text('number')),r.t);
      const match=r.price===null?'No match':data.bots[r.buyer].name+' buys 1 from '+data.bots[r.seller].name+' at '+r.price;
      assert.equal(text('cross'),match);
      assert.equal(text('assets'),'4 shares');
      assert.equal(text('total'),'8,000 cash');
      assert.equal((fields.rows.innerHTML.match(/<tr /g)||[]).length,8);
      for(let i=0;i<8;i++){
        click('rows',{bot:String(i)});
        assert.equal(text('name'),'B'+i+' · '+data.bots[i].name);
        assert(fields.settlement.innerHTML.includes(r.before[i]+' → '+r.after[i]));
        assert(fields.settlement.innerHTML.includes('→ '+r.cash[i].toLocaleString('en-US')));
        if(i===r.buyer||i===r.seller)assert(text('botDecision').includes('share at '+r.price));
        decisions++;
      }
      for(const id of ['ladder','tape','rows','plot','settlement','ranges'])
        assert(!/undefined|NaN|\bnull\b/.test(fields[id].innerHTML),id);
    }
  }
  console.log('PASS offline market replay,',decisions,'bot decisions and',sources.length,'selectable scenarios');
}

if(require.main===module)smoke(fs.readFileSync(path.join(__dirname,'index.html'),'utf8'));
module.exports={smoke};
