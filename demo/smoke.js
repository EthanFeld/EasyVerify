'use strict';
// Sanity check the actual offline bundle, including the UI callbacks.
// These DOM and canvas stand-ins do not test browser layout or pixels.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const html = fs.readFileSync(require('node:path').join(__dirname,'EasyVerify.html'),'utf8');
const ctx = new Proxy({}, {get:()=>()=>{}});
const element = ()=>({
  children:[],setAttribute(k,v){this[k]=v;},classList:{toggle(){}},
  append(child){this.children.push(child);},replaceChildren(){this.children=[];},
  getContext(){return ctx;},clientWidth:900,clientHeight:225
});
const nodes = new Map(Array.from(html.matchAll(/ id="([^"]+)"/g),m=>[m[1],element()]));
const document={getElementById:id=>nodes.get(id), createElement:element};
const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
vm.runInNewContext(script + `
  assert.equal(which,'T10');
  assert.ok(trace,$('error').textContent);
  assert.equal($('task').value,'T10');
  assert.equal($('view').value,'Compact');
  assert.deepEqual(labels.map(s=>images[s].length),[151,131,97,9]);
  assert.equal($('listing').textContent,listing(images.Compact));
  assert.equal($('task').children.length,12);
  assert.equal(examplesOrder.length,6);
  assert.equal($('protocol').children.length,10);
  for(const option of $('protocol').children){
    $('protocol').value=option.value;
    $('protocol').onchange();
    assert.equal(which,option.value);
    assert.equal($('source').value,protocols[which]);
    assert.ok(trace,which+' '+$('error').textContent);
    assert.equal(trace.fault,false);
    assert.ok(images.Compact.length<=64);
    if(which.startsWith('spi-mode'))assert.equal(trace.rx.at(-1),0x96);
    if(which.startsWith('uart-rx')){
      assert.equal(trace.rx.at(-1),0x69);
      assert.match($('summary').textContent,/Decoded 0x96/);
      $('pins').value='0';
      $('pins').onchange();
      assert.equal(trace.fault,true);
    }
    if(which==='jtag')assert.match($('summary').textContent,/Decoded 0x4B/);
    if(which==='ws2812'){
      assert.equal(first,18432);
      assert.equal(end-first,1800);
      $('zoom').onclick();
      assert.equal(first,0);
      assert.equal(end,38665);
    }
  }
  for(const option of $('task').children){
    $('task').value=option.value;
    $('task').onchange();
    assert.equal(which,option.value);
    assert.ok(trace,which+' '+$('error').textContent);
    assert.equal(trace.fault,false,which);
    assert.ok(images.Compact.length<=images.Search.length);
    for(const row of $('stats').children){
      row.onclick();
      assert.equal($('view').value,row.value);
      assert.equal(row['aria-pressed'],'true');
      assert.equal($('listing').textContent,listing(images[row.value]));
    }
  }
  $('pins').value='0';
  $('pins').onchange();
  assert.equal(trace.fault,true);
  $('reset').onclick();
  assert.equal(trace.fault,false);
  assert.match($('feasible').textContent,/162 schedules/);
  $('lag').value='15';
  $('tune').onclick();
  assert.match($('feasible').textContent,/no feasible/);
  for(const name of examplesOrder){
    buttons[name].onclick();
    assert.ok(trace, name + ' ' + $('error').textContent);
    if(name==='rz')assert.equal(images.Search.length,3);
    if(name==='spi')assert.equal(trace.rx.at(-1),0x96);
    for(const strategy of labels){
      $('view').value=strategy;
      $('view').onchange();
      assert.equal($('listing').textContent, listing(images[strategy]));
    }
    $('wave').onpointermove({offsetX:200});
    assert.ok(Number($('cursor').value)>0);
  }
  buttons.i2c.onclick();
  $('pins').value='0';
  $('pins').onchange();
  assert.equal(trace.fault,true);
  $('tx').value='Z';
  $('run').onclick();
  assert.match($('error').textContent,/TX byte/);
  $('reset').onclick();
  $('source').value='broken';
  $('run').onclick();
  assert.match($('error').textContent,/line 1/);
`,{document, window:{addEventListener(){}},assert},{timeout:60000});
console.log('Offline demo smoke test passed.');
