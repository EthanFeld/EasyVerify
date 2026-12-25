'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');

module.exports = function smoke(html) {
  // Run the actual embedded code with DOM stand-ins for the controls.
  const ids = Array.from(html.matchAll(/ id="([^"]+)"/g),m => m[1]);
  const nodes = new Map(ids.map(id=>[id,{
    setAttribute(k,v){this[k]=v;},
    getBoundingClientRect(){return {left:0,width:500};}
  }]));
  assert.equal(ids.length,nodes.size);
  const document={getElementById:id=>nodes.get(id)};
  const js=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(js+String.raw`
    assert.equal(view.first,29);
    assert.equal($('clock').value,'29');
    assert.match($('diagnostic').textContent,/"wait":0/);
    assert.match($('readout').innerHTML,/0x0A.*0x08/);
    for(const variantId of changes){
      $(variantId).onclick();
      assert.equal($('total').textContent,'4 / 4 match');
      assert.equal($('verdict').className,variantId==='clean'?'good':'bad');
      const tick={clean:-1,wait:29,sample:15}[variantId];
      assert.equal(view.first,tick);
      if(tick===15)assert.match($('readout').innerHTML,/0x02.*0x03/);
      $('clock').value='3';
      $('clock').oninput();
      assert.equal(position,3);
      $('jump').onclick();
      assert.equal(position,Math.max(0,tick));
      for(let i=0;i<4;i++){
        $('case'+i).onclick();
        assert.equal(pattern,i);
        assert.ok(view.same);
        $('jump').onclick();
        assert.equal(pattern,4);
        assert.equal(view.first,tick);
      }
    }
    $('reed').onclick();
    assert.equal(task.input.length,151);
    assert.equal(task.previous,97);
    assert.equal(task.images[0].words.length,9);
    assert.equal($('verdict').className,'good');
    for(let i=0;i<5;i++){
      $('stimulus').value=String(i);
      $('stimulus').onchange();
      assert.ok(view.same);
      assert.equal(view.length,277);
      $('graph').onclick({clientX:220});
      assert.ok(position>0);
      $('clock').value='276';
      $('clock').oninput();
      assert.equal(position,276);
    }
    $('vela').onclick();
    assert.equal(view.first,29);
  `,{document,assert,window:{addEventListener(){}}},{timeout:15000});
};
