'use strict';
const el=id=>document.getElementById(id);
const put=(id,text)=>{el(id).textContent=text;};
const byte=x=>'0x'+x.toString(16).padStart(2,'0').toUpperCase();
let item, tick, length, width, origin, lanes;
el('task').innerHTML=pairs.map((p,i)=>'<option value="'+i+'">'+String(i+1).padStart(2,'0')+' / '+p.id.toUpperCase()+'</option>').join('');

function pin(d,p) {
  if (d===undefined) return '–';
  if (!(d&(16<<p))) return 'Z';
  return (d>>p)&1;
}
function value(lane,t) {
  if (t>=lane.ticks) return '–';
  let v;
  for (const [start,d] of lane.edges) {
    if (start>t) break;
    v=d;
  }
  return pin(v,lane.p);
}
function plot() {
  const end=origin+width;
  const x=t=>1000*(t-origin)/width;
  const height=34*lanes.length;
  const graph=el('graph');
  graph.setAttribute('viewBox','0 0 1000 '+height);
  graph.style.height=height+'px';
  const path=(line,color,dash='')=>'<path d="'+line+'" stroke="'+color+
    '" stroke-width="1.7" fill="none" vector-effect="non-scaling-stroke" stroke-dasharray="'+dash+'"/>';
  const grid=[];
  const gap=Math.ceil(width/4);
  for(let t=origin;t<end;t+=gap) grid.push(t);
  let svg=grid.map(t=>path('M'+x(t)+' 0V'+height,'#1d3549')).join('');
  const axis=el('axis');
  axis.style.position='relative';
  axis.style.height='15px';
  axis.innerHTML=grid.filter(t=>end-t>width*.12).map(t=>'<span style="position:absolute;left:'+x(t)/10+'%">'+t+'</span>').join('')+
    '<span style="position:absolute;right:0">'+end+'</span>';
  el('labels').innerHTML=lanes.map((lane,i)=>{
    const mid=34*i+17;
    const y=v=>mid+(v==='Z'?0:v?-9:9);
    let prev;
    for (let j=0;j<lane.edges.length;j++) {
      const [t,d]=lane.edges[j];
      const stop=Math.min(end,lane.edges[j+1]?.[0]??lane.ticks);
      if(t>=end) break;
      if(stop<=origin) continue;
      const v=pin(d,lane.p), start=x(Math.max(t,origin));
      if(prev!==undefined && prev!==v)
        svg+=path('M'+start+' '+y(prev)+'V'+y(v),'var(--'+lane.color+')');
      svg+=path('M'+start+' '+y(v)+'H'+x(stop),'var(--'+lane.color+')',v==='Z'?'4 4':'none');
      prev=v;
    }
    return '<div class="label '+(lane.color==='peer'?'s':lane.color)+'">'+lane.title+' P'+lane.p+'<b>'+value(lane,tick)+'</b></div>';
  }).join('');
  const at=x(tick+.5);
  svg+='<rect x="'+x(tick)+'" y="0" width="'+1000/width+'" height="'+height+'" fill="#ffffff12"/>';
  graph.innerHTML=svg+path('M'+at+' 0V'+height,'#fff');
  put('cursor','Tick '+tick);
  el('slide').value=String(tick);
  el('zoom').disabled=width<=8;
}
function seek(t,center=false) {
  tick=Math.max(0,Math.min(length-1,t));
  if(center || tick<origin || tick>=origin+width)
    origin=Math.max(0,Math.min(length-width,tick-Math.floor(width/2)));
  plot();
}
function select(i) {
  i=(i+pairs.length)%pairs.length;
  el('task').value=String(i);
  item=pairs[i];
  const {a,b,diff,peer}=item;
  length=width=Math.max(a.ticks,b.ticks);
  el('slide').max=String(length-1);
  const summary=r=>r.ticks+' ticks · RX '+byte(r.rx)+' · '+(r.fault?'Fault':'No fault');
  put('left','A · Original #'+a.id);
  put('right','B · Mutation #'+b.id);
  put('na',summary(a)); put('nb',summary(b));
  put('edit','Word '+item.word+' / bit '+item.bit+' flipped');
  put('finding',diff===null ?
    'Identical drives. Final RX changes from '+byte(a.rx)+' to '+byte(b.rx)+'.' :
    'First difference at tick '+diff+' · '+item.reason);
  put('jump',diff===null?'Final tick':'First change');
  put('contract',item.contract+' Nominal clock '+item.hz.toLocaleString('en-US')+' Hz. Example byte 0xA6.');
  put('peer',peer?'S shows the programmed peer stimulus, separate from the captured A and B outputs.':'');
  lanes=[];
  for(let p=0;p<4;p++) {
    lanes.push({...a,p,color:'a',title:'A'},{...b,p,color:'b',title:'B'});
    if(peer && peer.edges.some(([,v])=>v&(16<<p)))
      lanes.push({...peer,p,color:'peer',title:'S'});
  }
  focusChange();
}
function focusChange() {
  width=item.diff===null?length:Math.min(length,40);
  seek(item.diff??length-1,true);
}
el('task').onchange=()=>select(+el('task').value);
el('prev').onclick=()=>select(+el('task').value-1);
el('next').onclick=()=>select(+el('task').value+1);
el('slide').oninput=()=>seek(+el('slide').value);
el('graph').onclick=e=>{
  const rect=el('graph').getBoundingClientRect();
  seek(origin+Math.min(width-1,Math.floor(width*(e.clientX-rect.left)/rect.width)));
};
el('back').onclick=()=>seek(tick-1);
el('ahead').onclick=()=>seek(tick+1);
el('jump').onclick=focusChange;
el('zoom').onclick=()=>{width=Math.min(length,Math.max(8,Math.ceil(width/5)));seek(tick,true);};
el('full').onclick=()=>{width=length;seek(tick,true);};
select(0);
