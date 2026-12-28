'use strict';
// Exercise the exact offline artifact. DOM and canvas doubles check behavior,
// data and geometry without needing a browser or rendering pixels.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {collect,bundle}=require('./build');
const file=path.join(__dirname,'index.html');
const html=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
// Optional CI mode compares the artifact to a fresh run without writing it.
const args=process.argv.slice(2);
if (args[0]==='--from') {
  assert(args.length===2,'Expected --from <RTL run folder>');
  args.shift();
}
assert(args.length<=1,'Expected zero or one RTL run folder');
if (args.length) {
  const fresh=bundle(collect(args[0]));
  if(html!==fresh){
    let i=0;
    while(i<html.length&&html[i]===fresh[i])i++;
    const context=s=>JSON.stringify(s.slice(Math.max(0,i-60),i+90));
    assert.fail('Stale offline bundle at offset '+i+'\nSaved '+context(html)+'\nFresh '+context(fresh));
  }
}
assert(!/<(?:script|link|img|iframe)\b[^>]*\s(?:src|href)=|\bfetch\(|\bXMLHttpRequest\b/i.test(html));
const values=html.match(/<script type="application\/json" id="cases">([\s\S]+?)<\/script>/)[1];
const script=html.match(/<script>([\s\S]+?)<\/script>/)[1];
const points=[];
const ctx=new Proxy({}, {get(target,key){
  if (key in target) return target[key];
  return (...args)=>{
    for (const x of args) if (typeof x==='number') assert(Number.isFinite(x),String(key));
    if (key==='clearRect') points.length=0;
    if (key==='lineTo') points.push(args);
  };
}});
function node() {
  return {
    style:{},dataset:{},children:[],value:'',scrollTop:0,offsetHeight:32,
    clientHeight:300,clientWidth:800,setPointerCapture(){},
    getBoundingClientRect(){return {left:0,top:0};},
    setAttribute(k,v){this[k]=v;},
    append(...items){this.children.push(...items);},
    replaceChildren(){this.children=[];},
    click(){if (!this.disabled) this.onclick();},
    getContext(){return ctx;}
  };
}
const nodes=new Map();
for (const [,id] of html.matchAll(/\sid="([^"]+)"/g)) {
  assert(!nodes.has(id),'Duplicate DOM id '+id);
  nodes.set(id,node());
}
nodes.get('cases').textContent=values;
const document={getElementById:id=>nodes.get(id),createElement:node};
const location={hash:''};
const history={replaceState(a,b,url){location.hash=url;}};
const checks=String.raw`
  assert.equal($("list").children.length,cases.length);
  assert.equal($("total").textContent,cases.length);
  for (const button of [...$("list").children]) {
    button.click();
    const c=current;
    assert.equal($("title").textContent,button.dataset.id);
    assert.equal(location.hash,"#"+c.id);
    assert.equal($("result").textContent,c.events[c.hit][3]);
    assert.equal($("change").hidden,!c.alternate);
    if(c.alternate){
      $("change").click();
      assert.equal(current,c.alternate);
      assert.equal($("result").textContent,current.events[current.hit][3]);
      assert.equal($("events").children.length,current.events.length);
      assert.equal($("code").textContent,current.images[0].listing.trimEnd());
      assert($("rule").textContent.includes("Must be absent"));
      $("change").click();
      assert.equal(current,c);
    }
    assert.equal($("events").children.length,c.events.length);
    assert.equal(selected,c.hit);
    assert.equal(last-first,c.cycles);
    let lines=0;
    for (const p of c.map) if (p!==null) {
      lines++;
      for (let i=1;i<c.edges.length;i++)
        if ((c.edges[i-1][1]^c.edges[i][1])>>p&1) lines+=2;
    }
    assert.equal(points.length,lines,c.id+" waveform transitions");
    for (let i=0;i<c.images.length;i++) {
      $("chip").value=String(i);
      $("chip").onchange();
      const image=c.images[i];
      $("listing").click();
      assert.equal($("code").textContent,image.listing.trimEnd());
      $("source").click();
      assert.equal($("code").textContent,image.source.trimEnd());
      assert.equal($("rows").hidden,!image.rows);
      if (image.rows) {
        $("rows").click();
        const table=$("code").textContent.split("\n").slice(1);
        assert.equal(table.length,image.rows);
        table.forEach((row,j)=>assert.equal(row.trim().split(/\s+/).slice(1).join(","),image.data.map(d=>d[j]).join(",")));
      }
    }
    $("events").children[0].click();
    assert.equal(selected,0);
    $("hit").click();
    assert.equal(selected,c.hit);
    const [a,b]=match(c);
    assert(first<=a&&last>=b);
  }
  const id=cases[0].id;
  $("search").value=id.toUpperCase();
  $("search").oninput();
  assert([...$("list").children].some(n=>n.dataset.id===id));
  $("search").value="__NO_MATCH__";
  $("search").oninput();
  assert.equal($("list").children.length,0);
  assert($("workspace").hidden&&!$("empty").hidden);
  $("clear").click();
  assert(!$("workspace").hidden);
  $("bus").value="spi";
  $("bus").onchange();
  assert.equal($("list").children.length,cases.filter(c=>c.stack[0]==="spi").length);
  $("bus").value="";
  $("storage").value="paired";
  $("storage").onchange();
  assert.equal($("list").children.length,cases.filter(c=>c.images.some(h=>h.lanes===2)).length);
  $("clear").click();
  location.hash="#"+(library.has("usb_request")?"usb_request":id);
  window.onhashchange();
  assert.equal(current.id,location.hash.slice(1));
  wave.clientWidth=298;
  window.onresize();
  $("reset").click();
  $("in").click();
  assert(last-first<current.cycles);
  const before=first;
  wave.onpointerdown({clientX:150,pointerId:2});
  wave.onpointermove({clientX:100});
  wave.onpointerup();
  assert(first>before);
  wave.onpointermove({clientX:100});
  assert($("readout").textContent.includes("="));
  wave.onwheel({preventDefault(){},deltaY:-1,clientX:120});
  assert(first>=0&&last<=current.cycles);
  wave.onkeydown({preventDefault(){},key:"Home"});
  assert.equal(last-first,current.cycles);
`;
vm.runInNewContext(script+'\n'+checks,{document,location,history,window:{devicePixelRatio:2},assert,points});
console.log('PASS offline sigrok explorer · '+JSON.parse(values).length+' cases · pad transitions, annotations, firmware, rows, filters and zoom');
