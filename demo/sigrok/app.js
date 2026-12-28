'use strict';
const $=id=>document.getElementById(id);
const text=(id,value)=>{$(id).textContent=value;};
const el=(tag,value)=>{
  const node=document.createElement(tag);
  node.textContent=value;
  return node;
};
const cases=JSON.parse($('cases').textContent);
const library=new Map(cases.map(c=>[c.id,c]));
const sorted=cases.slice().sort((a,b)=>a.id.localeCompare(b.id,'en'));
const channels={
  spi:'CLK MISO MOSI CS',i2c:'SCL SDA',uart:'RX TX',onewire_link:'1-Wire',
  usb_signalling:'D+ D−',usb_power_delivery:'CC1 CC2',jtag:'TDI TDO TCK TMS',
  swd:'SWCLK SWDIO',mdio:'MDC MDIO',caliper:'CLK DATA',ps2:'CLK DATA',
  i2s:'SCK WS SD',tdm_audio:'Bitclk Sync Data',microwire:'CS SK SI SO',
  sle44xx:'RST CLK I/O',maple_bus:'SDCKA SDCKB',sda2506:'CLK DATA CE',
  stepper_motor:'Step Dir',avr_pdi:'RESET DATA',wiegand:'D0 D1',graycode:'D0 D1',
  can:'CAN',swim:'SWIM',cec:'CEC'
};
const colors=['#83f5ca','#8bcbff','#ffd185','#d5aeff'];
const wave=$('wave');
const ctx=wave.getContext('2d');
let current,selected,first,last,chip=0,tab='listing',names,plot,cursor=null,drag=null;
const match=c=>c.events[c.hit];
const clamp=(n,lo,hi)=>Math.min(hi,Math.max(n,lo));
const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:3});
function duration(ticks) {
  const sec=ticks/current.rate;
  return sec>=1?fmt(sec)+' s':sec>=0.001?fmt(sec*1e3)+' ms':
    sec>=0.000001||!sec?fmt(sec*1e6)+' µs':fmt(sec*1e9)+' ns';
}
function reveal(container,index) {
  const item=container.children[index];
  if (!item) return;
  const y=item.getBoundingClientRect().top-container.getBoundingClientRect().top;
  if (y<0||y+item.offsetHeight>container.clientHeight)
    container.scrollTop+=y-(container.clientHeight-item.offsetHeight)/2;
}
function filterList() {
  const q=$('search').value.toLowerCase().trim().split(/\s+/);
  const bus=$('bus').value,mode=$('storage').value;
  const shown=sorted.filter(c=>{
    const base=c.stack[0];
    const group=['spi','i2c','uart','onewire_link','usb_signalling'].includes(base)?base:'other';
    if (bus&&bus!==group) return false;
    if (mode==='buffer'&&!c.images.some(x=>x.rows)) return false;
    if (mode==='literal'&&c.images.some(x=>x.rows)) return false;
    if (mode==='paired'&&!c.images.some(x=>x.lanes===2)) return false;
    const fields=[...c.stack,c.label,match(c)[3]].join(' ').toLowerCase();
    return q.every(s=>fields.includes(s));
  });
  const list=$('list');
  list.replaceChildren();
  text('count',shown.length+' of '+cases.length);
  $('empty').hidden=shown.length>0;
  $('workspace').hidden=!shown.length;
  for (const c of shown) {
    const button=el('button','');
    button.className='item';
    button.title=c.label;
    const use=c.images.map(h=>String(h.words).padStart(2)+' / '+String(h.rows).padStart(2)).join('\n');
    button.append(el('span',c.id),el('small',use));
    button.onclick=()=>openCase(c);
    button.dataset.id=c.id;
    list.append(button);
  }
  if (shown.length) openCase(shown.includes(current)?current:shown[0]);
}
function clearFilters() {
  for (const key of ['search','bus','storage']) $(key).value='';
  filterList();
}
function openCase(c) {
  current=c;
  cursor=drag=null;
  first=0;last=c.cycles;chip=0;tab='listing';
  // The replay file already maps paired physical pads to decoder channels.
  const labels=(channels[c.stack[0]]||'').split(' ');
  names=c.map.map((p,i)=>labels[i]||(c.map.length===1?'Data':'D'+i));
  const buttons=$('list').children;
  for (let k=0;k<buttons.length;k++) {
    const active=buttons[k].dataset.id===c.id;
    buttons[k].setAttribute('aria-current',String(active));
    if (active) reveal($('list'),k);
  }
  if (location.hash!=='#'+c.id) {
    // Some local file viewers disallow rewriting history. Selection still works.
    try {history.replaceState(null,'','#'+c.id);} catch {}
  }
  text('title',c.id);
  text('label',c.label);
  const original=library.get(c.id);
  $('change').hidden=!original.alternate;
  text('change',original===c?'Change one byte':'Restore original');
  $('change').onclick=()=>openCase(original===c?original.alternate:original);
  text('usage',c.images.length+' chip'+(c.images.length===1?'':'s')+' · '+
    c.images.map(h=>h.words+' words / '+h.rows+' rows').join('  +  '));
  text('stack',c.stack.length===1?'Logic  ›  '+c.id:'Logic  ›  '+c.stack.join('  ›  '));
  text('result',match(c)[3]);
  const hz=c.rate>=1e6?fmt(c.rate/1e6)+' MHz':fmt(c.rate/1000)+' kHz';
  text('timing',hz+' · '+fmt(c.cycles)+' cycles · '+duration(c.cycles));
  text('rule','Pattern (case insensitive)\n'+c.expect+
    (c.required.length?'\n\nAlso required\n'+c.required.join('\n'):'')+
    (c.forbid.length?'\n\nMust be absent\n'+c.forbid.join('\n'):'')+'\n\nDecoder options\n'+
    (Object.keys(c.options).length?JSON.stringify(c.options,null,2):'Defaults'));
  text('eventTitle',c.events.length+' annotation'+(c.events.length===1?'':'s'));
  $('events').replaceChildren();
  c.events.forEach(([a,b,kind,value],i)=>{
    const button=el('button','');
    button.className='event';
    button.append(el('small',(i===c.hit?'✓ Match  ·  ':'')+kind+'   ·   '+fmt(a)+'–'+fmt(b)),
      el('span',value));
    button.onclick=()=>select(i,true);
    $('events').append(button);
  });
  $('chip').replaceChildren();
  c.images.forEach((_,i)=>{
    const opt=el('option','Chip '+(i+1));opt.value=String(i);$('chip').append(opt);
  });
  $('chip').hidden=c.images.length<2;
  $('chip').value='0';
  showCode();
  select(c.hit,false);
}

function showCode() {
  const image=current.images[chip];
  const {words,rows,lanes,data}=image;
  if (!rows&&tab==='rows') tab='listing';
  text('resources',words+'/64 words  ·  '+rows+'/64 rows  ·  '+lanes+' lane'+(lanes===1?'':'s'));
  $('rows').hidden=!rows;
  for (const k of ['listing','source','rows']) $(k).setAttribute('aria-pressed',String(k===tab));
  const stem=current.id+'-'+chip;
  text('filename',tab==='rows'?(lanes===2?'rows + second':stem+'.rows.hex'):stem+(tab==='source'?'.ev':'.lst'));
  if (tab==='rows') {
    const table=['Row    A'+(lanes===2?'     B':'')];
    for (let i=0;i<rows;i++) table.push(String(i).padStart(3)+'    '+data.map(d=>d[i]).join('    '));
    text('code',table.join('\n'));
  } else text('code',image[tab].trimEnd());
  $('code').scrollTop=$('code').scrollLeft=0;
}
function select(i,fit) {
  selected=i;
  const [a,b,kind,value]=current.events[i];
  text('eventText',kind+'  ·  '+value+'  ·  '+fmt(a)+'–'+fmt(b)+' cycles ('+duration(b-a)+')');
  const list=$('events');
  for (let k=0;k<list.children.length;k++)
    list.children[k].setAttribute('aria-current',String(k===i));
  reveal(list,i);
  if (fit) fitSelection(); else draw();
}
function view(start,span) {
  span=clamp(Math.round(span),Math.min(4,current.cycles),current.cycles);
  first=clamp(Math.round(start),0,current.cycles-span);
  last=first+span;
  cursor=null;
  draw();
}
function fitSelection() {
  const [a,b]=current.events[selected];
  const span=Math.max(16,(b-a)*1.45);
  view((a+b-span)/2,span);
}
function zoom(factor,fraction=.5) {
  const span=(last-first)*factor;
  view(first+((last-first)-span)*fraction,span);
}
function pan(dir) {
  view(first+dir*Math.max(1,Math.round((last-first)*.3)),last-first);
}
function at(t) {
  let lo=0,hi=current.edges.length;
  while (hi-lo>1) {
    const mid=(hi+lo)>>1;
    if (current.edges[mid][0]<=t) lo=mid; else hi=mid;
  }
  return lo;
}

function draw() {
  if (!current||$('workspace').hidden) return;
  const lanes=current.map.map((pin,i)=>({pin,name:names[i]})).filter(d=>d.pin!==null);
  const w=wave.clientWidth||600;
  const lane=lanes.length<3?64:49;
  const h=lane*lanes.length+49;
  const dpr=Math.min(3,window.devicePixelRatio||1);
  wave.style.height=h+'px';
  if (wave.width!==Math.round(w*dpr)||wave.height!==Math.round(h*dpr)) {
    wave.width=Math.round(w*dpr);wave.height=Math.round(h*dpr);
  }
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  const span=last-first,x0=75,width=Math.max(1,w-x0-18);
  const x=t=>x0+(t-first)*width/span;
  plot={x0,width};
  const [a,b]=current.events[selected];
  if (a<=last&&b>=first) {
    const start=x(Math.max(a,first)),end=x(Math.min(b,last));
    ctx.fillStyle='#f9bf491c';ctx.fillRect(start,0,Math.max(2,end-start),h-30);
    ctx.fillStyle='#ffcf70';ctx.fillRect(start,0,Math.max(2,end-start),3);
  }
  const step=span/Math.max(2,Math.floor(width/90));
  const scale=10**Math.max(0,Math.floor(Math.log10(step)));
  const tick=[1,2,5,10].find(n=>n*scale>=step)*scale;
  ctx.font='11px Consolas, monospace';ctx.textAlign='center';
  for (let t=Math.ceil(first/tick)*tick;t<=last;t+=tick) {
    const pixel=x(t);
    ctx.fillStyle='#254350';ctx.fillRect(pixel,5,1,h-30);
    ctx.fillStyle='#a8c3cd';
    ctx.fillText(fmt(t),Math.min(pixel,w-32),h-9);
  }
  ctx.textAlign='left';ctx.fillText('Cycle',14,h-9);
  const startEdge=at(first);
  lanes.forEach(({pin,name},i)=>{
    const top=12+i*lane,low=top+lane-21;
    const y=v=>(v>>pin)&1?top:low;
    ctx.fillStyle='#284553';ctx.fillRect(0,low+10,w,1);
    ctx.fillStyle=colors[i];ctx.fillText(name,14,(low+top)/2+4);
    ctx.strokeStyle=colors[i];ctx.lineWidth=1.7;
    let prev=y(current.edges[startEdge][1]);
    ctx.beginPath();ctx.moveTo(x0,prev);
    for (let j=startEdge+1;j<current.edges.length;j++) {
      const [t,value]=current.edges[j];
      if (t>last) break;
      const next=y(value);
      if (next===prev) continue;
      ctx.lineTo(x(t),prev);ctx.lineTo(x(t),next);prev=next;
    }
    ctx.lineTo(x(last),prev);ctx.stroke();
  });
  if (cursor!==null) {
    ctx.fillStyle='#ffdc94';ctx.fillRect(x(cursor),0,1,h-28);
    const v=current.edges[at(cursor)][1];
    text('readout',fmt(cursor)+'  ·  '+duration(cursor)+'  ·  '+
      lanes.map(({pin,name})=>name+'='+((v>>pin)&1)).join(' '));
  } else text('readout','Drag to pan · Scroll to zoom');
  text('window',fmt(first)+'–'+fmt(last)+' cycles · '+duration(span));
  $('left').disabled=first===0;$('right').disabled=last===current.cycles;
  $('in').disabled=span<=4;$('out').disabled=span===current.cycles;
}
function fraction(e) {
  return clamp((e.clientX-wave.getBoundingClientRect().left-plot.x0)/plot.width,0,1);
}
wave.onwheel=e=>{
  e.preventDefault();
  zoom(e.deltaY<0 ? .72 : 1/.72,fraction(e));
};
wave.onpointerdown=e=>{
  drag={x:e.clientX,start:first};
  wave.setPointerCapture(e.pointerId);
};
wave.onpointermove=e=>{
  if (drag) view(drag.start-(e.clientX-drag.x)*(last-first)/plot.width,last-first);
  else {cursor=Math.min(last-1,first+Math.floor(fraction(e)*(last-first)));draw();}
};
wave.onpointerup=wave.onpointercancel=()=>{drag=null;};
wave.onpointerleave=()=>{cursor=null;draw();};
wave.onkeydown=e=>{
  const key={ArrowLeft:'left',ArrowRight:'right','+':'in','=':'in','-':'out',Home:'reset'}[e.key];
  if (key) {e.preventDefault();$(key).click();}
};
$('focus').onclick=fitSelection;
$('reset').onclick=()=>view(0,current.cycles);
$('hit').onclick=()=>select(current.hit,true);
$('left').onclick=()=>pan(-1);
$('right').onclick=()=>pan(1);
$('in').onclick=()=>zoom(.5);
$('out').onclick=()=>zoom(2);
for (const key of ['listing','source','rows']) $(key).onclick=()=>{tab=key;showCode();};
$('chip').onchange=()=>{chip=Number($('chip').value);showCode();};
$('search').oninput=$('bus').onchange=$('storage').onchange=filterList;
$('clear').onclick=clearFilters;
window.onresize=draw;
window.onhashchange=()=>{
  const target=library.get(location.hash.slice(1));
  if (target&&target!==current) {current=target;clearFilters();}
};
text('total',cases.length);
text('single',cases.filter(c=>c.images.length===1).length);
current=library.get(location.hash.slice(1))||library.get('spiflash')||cases[0];
clearFilters();
