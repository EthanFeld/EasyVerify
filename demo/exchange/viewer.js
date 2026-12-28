'use strict';
const $=id=>document.getElementById(id);
const html=(id,s)=>$(id).innerHTML=s;
const set=(id,s)=>$(id).textContent=s;
const fmt=v=>v.toLocaleString('en-US');
const tag=id=>D.names[id%8]+' #'+id;
const limit=(r,i)=>r.orders[i]?r.mid+(1-2*r.before[i])*(r.orders[i]===2?1:-1):null;
let t=33,mode='shock',chosen=33,timer=null;
const current=()=>D.runs[mode][t];
const x=i=>24+i*15,y=p=>15+10*(105-p);
function plot(){
  const line=run=>run.map(r=>x(r.t)+','+y(r.price)).join(' ');
  const marks=D.diffs.map(i=>'<rect x="'+(x(i)-3)+'" y="125" width="6" height="9" rx="2" fill="#e96128"/>').join('');
  const labels=[0,15,31,47,63].map(i=>'<text x="'+x(i)+'" y="151" text-anchor="middle">'+(i+1)+'</text>').join('');
  const guides=[96,100,104].map(v=>'<path d="M24 '+y(v)+'h945" stroke="#dae0df"/><text x="0" y="'+(y(v)+4)+'">'+v+'</text>').join('');
  const traces=['base','shock'].map((key,i)=>{
    const run=D.runs[key],color=i?'#dc5017':'#006b68';
    return '<polyline points="'+line(run)+'" fill="none" stroke="'+color+'" stroke-width="'+(i?2.3:3)+'" '+(i?'stroke-dasharray="5 5"':'')+'/>'+
      '<circle cx="'+x(t)+'" cy="'+y(run[t].price)+'" r="'+(i?4:7)+'" fill="'+color+'" stroke="white" stroke-width="1.5"/>';
  }).join('');
  return '<svg viewBox="0 0 993 156" aria-hidden="true">'+guides+
    '<path d="M519 6v114" stroke="#e96128" stroke-dasharray="2 3"/>'+
    '<rect x="'+(x(t)-6)+'" y="5" width="12" height="133" rx="5" fill="#142c42" opacity=".09"/>'+
    '<path d="M'+x(t)+' 5v130" stroke="#142c42"/>'+traces+marks+labels+'</svg>';
}
function matchup(key,title){
  const r=D.runs[key][t];
  return '<div><div class="eyebrow">'+title+' · Ref '+r.mid+'</div><div class="pair">'+
    '<button data-pick="'+key+'-'+r.buyer+'"><small>Buyer</small>'+tag(r.buyer)+'</button>'+
    '<b><small>Price</small>'+r.price+'</b>'+
    '<button data-pick="'+key+'-'+r.seller+'"><small>Seller</small>'+tag(r.seller)+'</button></div></div>';
}
function inspect(r,i){
  const {j,fair,input}=D.seats[i],s=r.signals[i],held=r.before[i],rank=r.orders[i];
  const high=[1,5,7].includes(j),bit=high?Number(r.mid>=fair):r.up;
  const hit=Number(r.buyer===i||r.seller===i),tx=r.up+128*Number(r.mid>=fair);
  const key=[j,tx,held,s,7*hit].join();
  const steps=D.paths[key];
  const listing=steps.map(([clock,pc])=>'t'+String(clock).padStart(3,'0')+'   '+D.assembly[j][pc]).join('\n');
  const source=typeof input==='number'?tag(input)+' holding':input==='lag'?'Prior uptick':input==='edge'?'Prior off-centre trade':'Prior aggressive buy';
  const quote=!rank?'Idle':(held?'Ask ':'Bid ')+limit(r,i)+(rank===1?' · passive':' · aggressive');
  const competitor=held?r.ask:r.bid;
  const reason=!rank?'No order':competitor!==i?(r.orders[competitor]>rank?'Beaten on price by #':'Lost tie to #')+competitor:
    hit?'Filled at '+r.price:'Best on side, no cross';
  const rule=j===4?'Copy the Trend bot on the previous desk. Cross only when the tape agrees.':
    D.rules[j].replace('100',String(fair)).replace('of Echo','of the next desk’s Echo bot');
  const pnl=r.pnl[i];
  const row=(clock,label,value)=>'<div class="row"><code>'+clock+'</code><span>'+label+'</span><b>'+value+'</b></div>';
  const panel='<div class="bar"><h3>'+tag(i)+'</h3><small>'+D.assembly[j].length+' / 64 words</small></div><p>'+rule+'</p>'+
    row('0','P0 · Position',held?'Long':'Flat')+row('1','P3 · '+source,s)+
    row('7',high?'Reference ≥ '+fair:'Uptick',bit)+row('32–51','P'+(held+1)+' · Order',quote)+
    row('256','Exchange',reason)+row('361–363','Grant inputs',hit?'111':'000')+
    row('364','P0 · Position',held+' → '+r.after[i])+
    row('383','RX receipt','0x0'+(2*held+r.after[i]))+
    '<p>Cash <b>'+fmt(r.cash[i])+'</b> &nbsp; Marked P&amp;L <b>'+(pnl>0?'+':'')+pnl+'</b> · Host accounting</p>';
  return {listing,panel,steps};
}
function trader(){
  const r=current(),info=inspect(r,chosen);
  html('inspect',info.panel);
  set('listing','Clock   PC   Word       Instruction\n'+info.listing);
  html('grid',r.orders.map((a,i)=>{
    const hit=i===r.buyer||i===r.seller,side=!a?'idle':r.before[i]?'ask':'bid';
    const title=tag(i)+' · '+side+(a?' '+limit(r,i):'')+(hit?' · filled':'');
    return '<button class="'+side+(hit?' hit':'')+'" title="'+title+'" aria-label="'+title+'" aria-pressed="'+(chosen===i)+'" data-id="'+i+'">'+i+'</button>';
  }).join(''));
}
function render(){
  const r=current();
  set('num',t+1);
  $('scrub').value=t+1;
  html('plot',plot());
  html('compare',matchup('base','Original')+matchup('shock','One tick lower'));
  const count=k=>D.runs.base[t][k].filter((v,i)=>v!==D.runs.shock[t][k][i]).length;
  set('cause',t===33?'Value #33 is flat. At its threshold of 102 it sits out. At 101 it bids 102 and wins the tie with rank zero. Click either buyer or seller to inspect its chip.':
    t<33?'The two runs have identical inputs and positions up to this point.':
    'Same reference feed. '+count('before')+' starting positions, '+count('signals')+' signal bits and '+count('orders')+' order strengths differ between runs.');
  set('status',t===33?'Same price, new pair':D.prices.includes(t)?'New pair and price':D.diffs.includes(t)?'New pair, same price':'Same trade');
  for(const key of Object.keys(D.runs))$(key).setAttribute('aria-pressed',key===mode);
  set('caption',mode==='stress'?'Separate feed cycling through 96, 100 and 97. Fourteen auctions do not clear. The first is auction 25. The chart above always compares the two original experiments.':
    'Choose a bot to see how one 61-word program reads its peers and submits an order. Each row is a desk. Columns repeat the same eight strategies.');
  set('book',(mode==='stress'?'Stress':mode==='base'?'Original':'Edited')+' · Auction '+(t+1));
  set('activity',r.orders.filter(Boolean).length+' orders · Ref '+r.mid);
  const quote=i=>i==null?'none':'#'+i+' at '+limit(r,i);
  set('why','Best bid '+quote(r.bid)+'. Best ask '+quote(r.ask)+'. '+
    (r.price===null?'No cross. All positions stay unchanged.':'One unit trades at '+r.price+', the average of the two limits.')+
    ' Ties go to the lowest ID XOR '+r.phase+'.');
  trader();
  const b=D.big.rounds[t];
  set('wide','Standard feed · Auction '+(t+1)+'  /  '+tag(b.buyer)+' buys from '+tag(b.seller)+' at '+b.price+'.');
}
function scale(){
  const d=Number($('depth').value),p=D.profiles[d-3];
  set('population',fmt(p.bots)+' bots');
  set('time',p.period+' clocks · '+(p.period/60).toFixed(1)+' µs');
  const parts=[['Rank',p.priceTick],['Grant',p.grantTick-p.priceTick],['',32]];
  html('timing',parts.map(([label,n])=>'<div style="width:'+100*n/864+'%">'+label+'</div>').join(''));
  set('schedule',fmt(p.wrappers)+' logical chips · '+d+' levels · '+p.maxWords+' words in the largest program. Price at clock '+p.priceTick+', last grant starts at '+p.grantTick+', position at '+p.holdingTick+'. Times assume a shared 60 MHz clock.');
}
function stop(){
  if(timer!==null)clearInterval(timer);
  timer=null;
  set('play','▶ Play');
}
function seek(index,run=mode,id){
  mode=run;
  t=(index+64)%64;
  chosen=id??current().buyer??current().bid??0;
  render();
}
function manual(index,run=mode,id){stop();seek(index,run,id);}
$('play').onclick=()=>{
  if(timer!==null)return stop();
  if(t===63)seek(0);
  set('play','Ⅱ Pause');
  timer=setInterval(()=>{seek(t+1);if(t===63)stop();},880);
};
$('prev').onclick=()=>manual(t-1);
$('next').onclick=()=>manual(t+1);
$('reset').onclick=()=>manual(33,'shock');
$('jump').onclick=()=>manual(D.diffs.find(i=>i>t)??33,'shock');
$('scrub').oninput=e=>manual(Number(e.target.value)-1);
$('plot').onclick=e=>{
  const b=$('plot').getBoundingClientRect();
  manual(Math.max(0,Math.min(63,Math.round(((e.clientX-b.left)*993/b.width-24)/15))));
};
$('compare').onclick=e=>{
  const pick=e.target.closest('[data-pick]');
  if(!pick)return;
  const [run,id]=pick.dataset.pick.split('-');
  manual(t,run,Number(id));$('traders').scrollIntoView();
};
$('grid').onclick=e=>{
  const id=e.target.dataset.id;
  if(id===undefined)return;
  stop();chosen=Number(id);trader();
  $('grid').querySelector('[aria-pressed=true]').focus({preventScroll:true});
};
for(const key of Object.keys(D.runs))$(key).onclick=()=>manual(key==='stress'?24:t,key);
$('depth').oninput=scale;
$('depth').value=16;
set('neighborhood','All 77,170 legal feeds within two edits clear 64 trades. Across all accounts, final marked P&L runs from '+D.worst+' to +'+D.best+'. Of '+D.single+' legal one-tick edits, '+D.affected+' change a later trade. Auction 34 has the largest effect.');
scale();render();
