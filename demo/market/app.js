'use strict';
const capture=JSON.parse(document.getElementById('capture').textContent);
const {bots,initialMid,initialCash,clock,period,bounds,witnesses}=capture;
// Build the policy simulator into the offline file for endpoints without
// an RTL recording. Only those tapes are regenerated here.
const replay=(()=>{
  const module={};
  /* POLICY */
  return module.exports.scenario;
})();
const el=id=>document.getElementById(id);
const text=(id,value)=>{el(id).textContent=String(value);};
const html=(id,value)=>{el(id).innerHTML=value;};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label=n=>String(n).padStart(2,'0');
const qty=n=>n.toLocaleString('en-US');
const signed=n=>n>0?'+'+n:n<0?'−'+(-n):'0';
const ink=n=>n>0?'gain':n<0?'loss':'muted';
const sum=a=>a.reduce((n,x)=>n+x,0);
const limit=(r,i)=>i===null||!r.orders[i]?null:r.mid+(r.before[i]?-1:1)*(r.orders[i]===2?1:-1);
const fills=r=>r.price!==null;
const depth=(r,i)=>r.orders.reduce((s,o,k)=>s+Number(o&&r.before[k]===r.before[i]&&o===r.orders[i]),0);
const tied=r=>[r.bid,r.ask].some(i=>i!==null&&depth(r,i)>1);
const ceiling=106,floor=94;
const jumps=[
  ['Next trade',fills],
  ['Next tie at best price',tied],
  ['Next passive fill',r=>fills(r)&&r.mid!==r.price],
  ['Next midpoint fill',r=>r.mid===r.price],
  ['Next unfilled round',r=>!fills(r)],
  ['First round',r=>r.t===0],
  ['Final balances',r=>r.t===rounds.length-1]
];
let t=0,selected=0,timer=null,rounds,drawn,events;

function chart(r){
  const x=i=>i/(rounds.length-1)*1000;
  const y=p=>(ceiling-p)/(ceiling-floor)*200;
  const point=(u)=>x(u.t).toFixed(2)+','+y(u.mid).toFixed(2);
  const path=rounds.map(point).join(' L');
  const completed=rounds.slice(0,t+1).map(point).join(' L');
  let grid='',labels='';
  for(let p=ceiling;p>=floor;p-=2){
    grid+='<line x1="0" x2="1000" y1="'+y(p)+'" y2="'+y(p)+'" stroke="#33505d"/>';
    labels+='<span class="axis" style="top:'+y(p)/2+'%">'+p+'</span>';
  }
  for(const i of [0,16,32,48,63]){
    labels+='<span class="axis x" style="left:'+x(i)/10+'%">'+label(i)+'</span>';
  }
  const marks=drawn.map(u=>'<i class="print'+(u.t===t?' active':'')+'" style="left:'+x(u.t)/10+
    '%;top:'+y(u.price)/2+'%;opacity:'+(u.t>t ? .58 : 1)+'"></i>').join('');
  html('plot','<svg viewBox="0 0 1000 200" width="100%" height="100%" preserveAspectRatio="none">'+grid+
    '<path d="M'+path+'" stroke="#79acc7" opacity=".55" fill="none" stroke-width="1.6"/>'+
    '<path d="M'+completed+'" stroke="#91c4db" stroke-width="2" fill="none"/>'+
    '<line x1="'+x(t)+'" x2="'+x(t)+'" y1="-4" y2="205" stroke="#d7eef0" stroke-dasharray="4 3"/></svg>'+marks+labels);
  el('plot').setAttribute('aria-label','All 64 rounds. Selected '+t+'. Reference '+r.mid+
    (fills(r)?', execution '+r.price:'. No trade')+'. Dim points are later rounds. Use the round slider to inspect.');
  html('price',(r.price??'No trade')+' <span> / ref '+r.mid+'</span>');
  const tape=drawn.filter(u=>u.t<=t).reverse();
  text('count',tape.length+' trade'+(tape.length===1?'':'s')+' in '+(t+1)+' round'+(t?'s':''));
  text('elapsed',((t+1)*period*1e6/clock)+' µs elapsed');
  html('tape',tape.map(u=>'<button type="button" data-round="'+u.t+'" aria-current="'+(u.t===t)+
    '" aria-label="Round '+u.t+', '+esc(bots[u.buyer].name)+' bought from '+esc(bots[u.seller].name)+
    ' at '+u.price+'"><span class="muted">R'+label(u.t)+'</span> <span class="ask">'+
    esc(bots[u.seller].name)+'</span> → <span class="bid">'+esc(bots[u.buyer].name)+'</span><b>'+u.price+'</b></button>').join('')||
    '<span class="empty">No executions yet</span>');
  el('tape').scrollLeft=0;
}

function book(r){
  const bars=(level,side)=>{
    const ids=bots.map((_,i)=>i).filter(i=>r.before[i]===side&&limit(r,i)===level);
    if(!ids.length)return '<td>·</td>';
    return '<td title="'+esc(ids.map(i=>bots[i].name).join(', '))+'"><div style="background:linear-gradient(to '+
      (side?'right, #f9e1d5':'left, #c9ede3')+' '+ids.length*12.5+'%, transparent 0)">'+ids.length+'</div></td>';
  };
  html('ladder',[r.mid+1,r.mid,r.mid-1].map(p=>'<tr class="'+(p===r.price?'mark':'')+'">'+bars(p,0)+
    '<td>'+p+'</td>'+bars(p,1)+'</tr>').join(''));
  const b=limit(r,r.bid),a=limit(r,r.ask);
  text('phase','Phase '+r.phase);
  text('cross',fills(r)?bots[r.buyer].name+' buys 1 from '+bots[r.seller].name+' at '+r.price:'No match');
  text('reason',b===null&&a===null?'No orders on either side.':b===null?'No bid meets the sell side.':
    a===null?'No shares offered for sale.':b<a?'Best bid '+b+' is below the lowest ask of '+a+'.':
    b===a?'Best bid and ask meet at '+b+'. Both limits are respected.':
    'Bid '+b+' crosses ask '+a+'. The midpoint saves each side one tick against its limit.');
  text('signal','Reference '+r.mid+' · '+(r.up?'up':'down')+'. Phase '+r.phase+' breaks ties.');
  text('volume',r.orders.filter(Boolean).length+' of eight bots quote one share each.');
  text('trees','Best bid '+(b??'absent')+' and ask '+(a??'absent')+'. '+(tied(r)?'Priority breaks a tie.':'No tie at the top.'));
  text('decision','Code '+r.code+' means '+(fills(r)?'a trade at '+r.price:'no match')+'. The exchange takes 128 clocks from the first order bit.');
  text('effect',fills(r)?'Bots sample at 217 and 218, then 219 if needed. Positions flip at 220.':
    'No grants. Every bot keeps its share balance.');
}

function inspect(r){
  const i=selected,bot=bots[i],side=r.before[i],active=!!r.orders[i],executed=r.after[i]!==side;
  const prev=rounds[t-1],from=prev?.cash[i]??initialCash;
  const mark=side*(r.mid-(prev?.mid??initialMid));
  const edge=executed?(r.mid-r.price)*(r.after[i]-side):0;
  const winner=side?r.ask:r.bid;
  const outcome=!active?'No order this round.':executed?
    (side?'Sold':'Bought')+' a share at '+r.price+'. The '+(side?'minimum':'maximum')+' was '+limit(r,i)+'.':
    winner===i?'Best price on this side, but no crossing order.':
    limit(r,i)===limit(r,winner)?'Tied with '+bots[winner].name+' at '+limit(r,i)+'. Phase '+r.phase+
      ' gives '+bots[winner].name+' rank '+(winner^r.phase)+' ahead of '+(i^r.phase)+'.':
    bots[winner].name+' submitted a better price of '+limit(r,winner)+'.';
  text('name','B'+i+' · '+bot.name);
  text('words',bot.words+'/64 words');
  text('strategy',bot.strategy);
  text('observer',bot.watch+' = '+r.signals[i]+'   ·   Direction '+(r.up?'↑':'↓')+'   ·   Ref '+(r.high?'≥':'<')+' 100');
  text('botDecision',outcome);
  const item=(key,v,cls='')=>'<div><dt>'+key+'</dt><dd class="'+cls+'">'+v+'</dd></div>';
  html('settlement',item('Position',side+' → '+r.after[i])+item('Cash',qty(from)+' → '+qty(r.cash[i]))+
    item('Holding change',signed(mark),ink(mark))+item('Fill vs. reference',signed(edge),ink(edge))+
    item('Round P&amp;L',signed(edge+mark),ink(edge+mark)));
  text('pnlNote','Total P&L marks shares at the current reference, relative to opening wealth of '+
    qty(initialCash+bot.initial*initialMid)+' ticks. Cash is reconstructed from fills.');
}

function accounts(r){
  html('rows',bots.map((bot,i)=>{
    const held=r.before[i],filled=r.before[i]!==r.after[i],cls=held?'ask':'bid';
    const quote=r.orders[i]?'<span class="'+cls+'">'+(held?'Ask ':'Bid ')+limit(r,i)+'</span>':
      '<span class="muted">Idle</span>';
    const fill=filled?'<span class="outcome '+cls+'">'+(held?'−1':'+1')+'</span>':'<span class="muted">—</span>';
    return '<tr data-bot="'+i+'" aria-selected="'+(selected===i)+'"><td><button type="button" aria-pressed="'+
      (selected===i)+'" id="bot'+i+'"><span class="id">'+i+'</span>'+esc(bot.name)+'</button></td><td>'+quote+
      '</td><td>'+held+' → '+r.after[i]+'</td><td>'+fill+'</td><td>'+qty(r.cash[i])+
      '</td><td class="'+ink(r.pnl[i])+'">'+signed(r.pnl[i])+'</td></tr>';
  }).join(''));
  text('assets',sum(r.after)+' shares');
  text('total',qty(sum(r.cash))+' cash');
  text('value','Marked P&L '+signed(sum(r.pnl)));
  inspect(r);
}

function render(n){
  t=Math.max(0,Math.min(rounds.length-1,n));
  const r=rounds[t];
  el('prev').disabled=t===0;
  el('next').disabled=t===rounds.length-1;
  el('round').value=t;
  el('round').setAttribute('aria-valuetext','Round '+t);
  text('number',label(t));
  chart(r);
  book(r);
  accounts(r);
}
function stop(){
  clearInterval(timer);
  timer=null;
  text('play','▶ Play');
}
function seek(n){stop();render(n);}
el('round').oninput=()=>seek(Number(el('round').value));
el('prev').onclick=()=>seek(t-1);
el('next').onclick=()=>seek(t+1);
el('play').onclick=()=>{
  if(timer!==null)return stop();
  if(t===rounds.length-1)render(0);
  text('play','Ⅱ Pause');
  timer=setInterval(()=>{
    render(t+1);
    if(t===rounds.length-1)stop();
  },950);
};
el('plot').onclick=e=>{
  const box=el('plot').getBoundingClientRect();
  seek(Math.round((e.clientX-box.left)/box.width*(rounds.length-1)));
};
el('tape').onclick=e=>{
  const button=e.target.closest('[data-round]');
  if(button){
    seek(Number(button.dataset.round));
    el('round').focus({preventScroll:true});
  }
};
el('rows').onclick=e=>{
  const row=e.target.closest('[data-bot]');
  if(!row)return;
  stop();
  selected=Number(row.dataset.bot);
  accounts(rounds[t]);
  el('bot'+selected).focus({preventScroll:true});
};
el('jump').onchange=()=>{
  if(!el('jump').value)return;
  const test=events[Number(el('jump').value)][1];
  seek((rounds.find(r=>r.t>t&&test(r))??rounds.find(test)).t);
  el('jump').value='';
};
el('proofLink').onclick=()=>{el('evidence').open=true;};

const labels={minPnl:'worst P&L',maxPnl:'best P&L',minCash:'cash floor',minFills:'fewest fills',maxFills:'most fills'};
const sourceList=new Map([
  ['main',{title:'Reference session',trace:capture.rounds}],
  ['2minPnl',{title:'Pivot · worst P&L',trace:witnesses.pivot,bot:2}],
  ['3minPnl',{title:'Maker · worst P&L',trace:witnesses.maker,bot:3}],
  ['quiet',{title:'Fewest trades',trace:witnesses.quiet}],
  ['busy',{title:'Most trades',trace:witnesses.busy}]
]);
for(const [i,b] of bounds.bots.entries())for(const [metric,name] of Object.entries(labels)){
  const key=i+metric;
  if(!sourceList.has(key))sourceList.set(key,{title:b.name+' · '+name,bot:i,model:b[metric].tape});
}
function choices(model){
  return [...sourceList].filter(([,s])=>!!s.model===model).map(([key,s])=>
    '<option value="'+key+'">'+esc(s.title)+'</option>').join('');
}
html('source','<optgroup label="Recorded RTL">'+choices(false)+'</optgroup><optgroup label="Policy model">'+choices(true)+'</optgroup>');
const endpoint=(key,value,cls='')=>'<button type="button" class="'+cls+'" data-source="'+key+
  '" aria-label="Replay '+esc(sourceList.get(key).title)+' at '+value+'">'+value+'</button>';
function boundsTable(){
  const end=rounds.at(-1);
  const all=bounds.bots;
  const min=Math.min(...all.map(b=>b.minPnl.value)),max=Math.max(...all.map(b=>b.maxPnl.value));
  const pos=n=>100*(n-min)/(max-min);
  html('ranges',all.map((b,i)=>{
    const pnl=end.pnl[i],lo=b.minPnl.value,hi=b.maxPnl.value;
    return '<tr><td>'+esc(b.name)+'</td><td>'+endpoint(i+'minPnl',signed(lo),ink(lo))+'</td>'+
      '<td><span class="extent" aria-hidden="true"><i style="left:'+pos(lo)+'%;width:'+(pos(hi)-pos(lo))+
      '%"></i><u style="left:'+pos(0)+'%"></u><b style="left:'+pos(pnl)+'%"></b></span></td>'+
      '<td>'+endpoint(i+'maxPnl',signed(hi),ink(hi))+'</td><td class="current '+ink(pnl)+'">'+signed(pnl)+
      '</td><td>'+endpoint(i+'minCash',b.minCash.value)+'</td><td>'+endpoint(i+'minFills',b.minFills.value)+
      '</td><td>'+endpoint(i+'maxFills',b.maxFills.value)+'</td></tr>';
  }).join(''));
}
html('liquidity','Across all allowed reference tapes the exchange makes between '+endpoint('quiet',bounds.minTrades.value)+
  ' and '+endpoint('busy',bounds.maxTrades.value)+' trades. Select a bound to see a tape that reaches it.');
const makerFills=witnesses.maker.filter(r=>r.buyer===3||r.seller===3).length;
const makerPnl=bounds.bots[3].minPnl.value;
html('spotlights','<p>'+endpoint('3minPnl','Maker’s worst session')+' earns one tick on each of '+makerFills+
  ' fills. The inventory loses '+(makerFills-makerPnl)+' ticks between auctions. Maker ends at <b>'+
  signed(makerPnl)+'</b>.</p><p>'+endpoint('2minPnl','Pivot’s worst session')+
  ' ends at <b>'+signed(bounds.bots[2].minPnl.value)+'</b> ticks. Compare the positions and price moves with the '+
  endpoint('main','reference session')+'.</p>');
text('boundNote','The dark marker shows terminal P&L on the selected tape. The thin line marks zero. '+
  'The reference starts at 100 and moves to any different integer from 96 to 104. Dynamic programming covers '+
  qty(bounds.states)+' states across all layers and '+qty(bounds.transitions)+' transitions. Cash floors apply at every round. '+
  'Each endpoint can have a different witness. Five tapes have RTL captures. The other buttons run the policy model.');

function loadTape(key){
  stop();
  const s=sourceList.get(key);
  rounds=s.trace??replay(s.model);
  drawn=rounds.filter(fills);
  selected=s.bot??drawn[0]?.buyer??0;
  events=jumps.filter(([,test])=>rounds.some(test));
  el('source').value=key;
  text('sourceTag',s.trace?'RTL replay':'Policy model');
  el('sourceTag').className=s.trace?'tag':'tag model';
  html('jump','<option value="">Jump to…</option>'+events.map(([name],i)=>'<option value="'+i+'">'+name+'</option>').join(''));
  const last=rounds.at(-1);
  const summary=key==='3minPnl'?' · Maker earns '+makerFills+' ticks on fills and loses '+
    (makerFills-makerPnl)+' on inventory, ending at '+signed(makerPnl):
    s.bot===undefined?'':(' · '+bots[selected].name+' ends at '+signed(last.pnl[selected])+' ticks');
  text('intro',(s.trace?'Recorded on the connected RTL':'Software replay of a bound')+' · '+
    drawn.length+' trade'+(drawn.length===1?'':'s')+summary+'.');
  boundsTable();
  render(key==='main'?0:key.endsWith('minCash')?rounds.find(r=>r.cash[selected]===bounds.bots[selected].minCash.value).t:63);
}
el('source').onchange=()=>loadTape(el('source').value);
el('limits').onclick=e=>{
  const button=e.target.closest('[data-source]');
  if(!button)return;
  loadTape(button.dataset.source);
  el('auction').scrollIntoView();
  el('round').focus({preventScroll:true});
};
function opening(i){
  const row=capture.controls[i];
  const card=(title,value,tone='')=>'<div><small>'+title+'</small><b class="'+tone+'">'+value+'</b></div>';
  const holding=j=>(row.receipts[j]>>1)+' → '+(row.receipts[j]&1);
  html('faultFacts',card('Price',row.price)+card('Pivot shares',holding(2))+card('Value shares',holding(1))+
    card('Total units',row.units,row.units===4?'gain':'loss')+card('Total cash',qty(row.cash),row.cash===8000?'gain':'loss'));
  const message=[
    'Both bots record the transfer. Pivot pays 101 and Value receives 101.',
    'The first two samples disagree. The third confirms the fill and both sides settle.',
    'The first two samples agree on a missed fill. Value records a sale but Pivot never records a purchase. One share disappears.',
    'Word 19 still publishes 101. The changed instruction suppresses the seller grant, so Pivot buys while Value keeps its share. A fifth share appears.'
  ][i];
  text('faultResult','Pivot’s three grant levels were '+row.buyerSamples+'. '+message);
  for(let k=0;k<4;k++)el('f'+k).setAttribute('aria-pressed',String(k===i));
}
for(let k=0;k<4;k++)el('f'+k).onclick=()=>opening(k);
opening(0);
loadTape('main');
