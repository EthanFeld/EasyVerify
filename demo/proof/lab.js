// The only pre-recorded values here are pin stimuli and Icarus traces. Run the
// compiler, translation checker and trace comparisons again in the browser.
const {assemble,hex,listing} = require('./isa');
const {reschedule} = require('./reschedule');
const {check} = require('./check');
const {simulate} = require('./sim');
const $ = id => document.getElementById(id);
const set = (id,text) => { $(id).textContent=text; };
const pressed = (id,flag) => $(id).setAttribute('aria-pressed',String(flag));
const byte = n => '0x'+n.toString(16).toUpperCase().padStart(2,'0');
const isReed = () => task===records.reed;
const programs = [records.vela,records.reed];
const changes = ['clean','wait','sample'];
let task=records.vela, variant=1, pattern=4, view, position, left, count;

function compile(program) {
  program.input=assemble(program.source);
  const result=reschedule(program.input);
  program.previous=result.previous;
  for(const image of program.images){
    const words=result.words.slice();
    if(image.change){
      const {pc,bit}=image.change;
      words[pc]=(words[pc] ^ (1<<bit))>>>0;
    }
    if(words.join()!==image.words.join()) throw Error('RTL replay does not match this firmware');
  }
}
function unpack(capture) {
  // Each tick is four hex digits concatenating value, enable and RX.
  const ticks=capture.bus.match(/..../g).map((v,i) => ({
    pins:parseInt(capture.pins[i],16),value:parseInt(v[0],16),
    oe:parseInt(v[1],16),rx:parseInt(v.slice(2),16)
  }));
  return {...capture,ticks};
}
function compare(index) {
  const after=unpack(task.images[variant].traces[index]);
  let before=unpack(task.images[0].traces[index]);
  // The 151-word reference cannot be loaded. Replay the expanded image in
  // the interpreter against the very same inputs as the 9-word hardware run.
  if(isReed()){
    const trace=simulate(task.input,after.tx,t=>after.ticks[t].pins);
    before={fault:trace.fault,txFinal:trace.txFinal,ticks:Array.from(trace.pins,(pins,i) =>
      ({pins,value:trace.value[i],oe:trace.oe[i],rx:trace.rx[i]}))};
  }
  const length=Math.min(before.ticks.length,after.ticks.length);
  let first=-1;
  for(let t=0;t<length;t++){
    const a=before.ticks[t],b=after.ticks[t];
    if(a.pins!==b.pins) throw Error('Mismatched input stream');
    if(first<0 && (a.value!==b.value||a.oe!==b.oe||a.rx!==b.rx)) first=t;
  }
  const same=first<0 && before.ticks.length===after.ticks.length &&
    before.fault===after.fault && before.txFinal===after.txFinal;
  return {before,after,same,first,length};
}
function instruction(id,w,other) {
  const chars=[...hex(w).toUpperCase()].map((v,i) =>
    v===hex(other).toUpperCase()[i] ? v : '<mark>'+v+'</mark>').join('');
  const text=listing([w]).split(';')[0].trim().split(/\s+/).slice(2).join(' ');
  $(id).innerHTML='<span>0x'+chars+'</span><span>'+text+'</span>';
}
function displayVela(image){
  changes.forEach((id,i)=>pressed(id,i===variant));
  const pc=image.change?.pc ?? 5;
  const word=task.images[0].words[pc];
  set('word','Word '+pc+' · original / candidate');
  instruction('before',word,word);
  instruction('after',image.words[pc],word);
  set('change',[
    'Both images use the original wait. The core checks P2 for a high level for up to six clocks.',
    'The core now waits for a high level on P0. It should wait on P2. The six-clock deadline stays the same.',
    'After the wait, the core now shifts P0 into the receive register. It should sample P2.'
  ][variant]);
  let passes=0;
  for(let i=0;i<4;i++){
    const {same,after}=compare(i);
    passes+=Number(same);
    set('case'+i,(same?'✓ ':'× ')+byte(after.tx).slice(2));
    $('case'+i).setAttribute('aria-label','Replay public test '+(i+1)+', TX '+byte(after.tx)+
      (same?' passed':' failed'));
  }
  set('total',passes+' / 4 match');
}
function displayReed(image){
  const size=task.input.length;
  const lengths=[size,task.previous,image.words.length];
  $('bars').innerHTML=lengths.map((n,i)=>
    '<div class="baritem"><div class="line"><span>'+['Expanded source','Earlier optimizer','EasyVerify compact'][i]+
    '</span><b>'+n+' words</b></div><div class="track" style="--limit:'+64/size*100+
    '%"><div class="bar" style="width:'+n/size*100+'%;background:'+
    ['#9ab3b4','#5d7f84','#008268'][i]+'"></div></div></div>').join('');
  set('saving','The vertical line marks the 64-word limit. The earlier version exceeded it by '+
    (task.previous-64)+' words. The new version leaves '+(64-image.words.length)+' free.');
}
function verify(image) {
  let result, diagnostic;
  try{
    result=check(task.input,image.words);
    diagnostic=JSON.stringify(result,null,2);
  }catch(err){
    if(!err.message.startsWith('equivalence failed'))throw err;
    diagnostic=err.message;
  }
  set('diagnostic',diagnostic);
  set('verdict',result?'✓ Equivalent':'× Rejected');
  $('verdict').className=result?'good':'bad';
  set('explain',result?
    'All '+result.records+' symbolic records match, including sample times and transmit bit order.' :
    'The '+(variant===1?'wait':'sample')+' pin differs in '+diagnostic.split('\n')[0].split(' in ')[1]+
      '. No test pattern was needed to flag the change.');
  set('listingLabel',task.id+' · '+image.words.length+' loaded words · zero-based index');
  set('listing',listing(image.words));
}
function render() {
  const reed=isReed();
  pressed('vela',!reed);
  pressed('reed',reed);
  $('editor').hidden=reed;
  $('compression').hidden=!reed;
  const image=task.images[variant];
  set('tag',reed?'Reed  /  T10     ·     Compaction':'Vela  /  T06     ·     Fault injection');
  set('title',reed?'From '+task.input.length+' words to '+image.words.length+'. Same waveform.':
    'A one-bit error survived four tests.');
  set('intro',reed?
    'The optimizer joins identical drive intervals and moves transmit rotations to expose an eight-word loop. Compare the expanded program with the packed version running on a 64-word core.':
    'Flip a bit in a handshake program. The four public examples still match, but a symbolic check catches the wrong pin. Replay a fifth input to see where the two executions diverge.');
  if(reed)displayReed(image);
  else displayVela(image);
  verify(image);
  selectPattern(pattern);
}
function selectPattern(i) {
  pattern=i;
  $('stimulus').value=String(i);
  for(let j=0;j<4;j++)pressed('case'+j,j===i);
  view=compare(i);
  const {same,first,length,before,after}=view;
  set('notice',same?'All '+length+' clocks match':first>=0?'First difference · tick '+first:'Different termination');
  $('notice').className='status'+(same?' ok':'');
  let summary;
  if(isReed()){
    summary='Expanded model and compact RTL agree on drive, enable and receive state. Each strobe pair takes 23 clocks.';
  }else if(first>=0){
    const a=before.ticks[first],b=after.ticks[first];
    summary=variant===1?
      'At tick '+(first-1)+', P0 rises before P2. The candidate drops P1 one clock early. Its output changes to '+byte(b.value)+' while the original holds '+byte(a.value)+'.':
      'P0 and P2 disagree at the sample. The candidate receives '+byte(b.rx)+' while the original receives '+byte(a.rx)+'.';
  }else{
    summary=before.fault?'Both programs time out on the same tick. Matching a timeout counts as passing the test.':
      'Both programs finish with identical outputs, enable masks and receive bytes.';
    if(i!==4 && variant)summary+=' Select the held-out stream to expose the fault.';
  }
  set('scopeText',summary);
  $('clock').max=String(length-1);
  set('jump',first>=0?'First error':!isReed()&&i!==4?'Held-out':'Start');
  $('jump').onclick=()=>first>=0?seek(first):!isReed()&&i!==4?selectPattern(4):seek(0);
  seek(first>=0 ? first : 0);
}

function seek(t) {
  const {before,after,first,length,same}=view;
  position=Math.max(0,Math.min(t,length-1));
  $('clock').value=String(position);
  set('tick',position);
  const a=before.ticks[position], b=after.ticks[position];
  const sample=variant===2;
  const values=isReed()?
    [['P2 input',(a.pins>>2)&1],['Strobe P1',(b.value>>1)&1],['Model P0',a.value&1],['RTL P0',b.value&1]]:
    [['P2 input',(a.pins>>2)&1],['P0 input',a.pins&1],['Original '+(sample?'RX':'OUT'),byte(sample?a.rx:a.value)],
      ['Candidate '+(sample?'RX':'OUT'),byte(sample?b.rx:b.value)]];
  $('readout').innerHTML=values.map(([k,v])=>'<div><span>'+k+'</span><b>'+v+'</b></div>').join('');
  $('clock').setAttribute('aria-valuetext','Tick '+position+', '+values.map(([k,v])=>k+' '+v).join(', '));
  const colors=['#9abcfb','#d1adff','#82f5d1',same?'#f2fafa':'#ff9e7d'];
  const names=isReed()?['P2 input','P1 strobe','Model P0','RTL P0']:
    ['P2 input','P0 input','Ref '+(sample?'RX₀':'P1'),'Test '+(sample?'RX₀':'P1')];
  $('labels').innerHTML=names.map((name,k)=>'<div class="name" style="color:'+colors[k]+'">'+name+'</div>').join('');
  const width=$('plot').clientWidth || 500;
  count=Math.min(length,width<340?12:isReed()?26:20);
  left=Math.min(length-count,Math.max(0,position-Math.floor(count/2)));
  const cell=width/count;
  let drawing='', scale='';
  for(let x=0;x<count;x++){
    const px=cell*x, tick=left+x;
    const major=tick%(cell>22?2:4)===0;
    if(tick===first) drawing+='<rect x="'+px+'" width="'+cell+'" height="180" fill="#fd8c61" opacity=".16"/>';
    drawing+='<path d="M'+px+' 0v180" stroke="'+(major?'#34545f':'#1d4049')+'"/>';
    if(major)scale+='<span style="left:'+((x+.5)*100/count)+'%">'+tick+'</span>';
  }
  const raw=Array.from({length:count},(_,x)=>{
    const r=before.ticks[left+x],s=after.ticks[left+x];
    return isReed()?[(r.pins>>2)&1,(s.value>>1)&1,r.value&1,s.value&1]:
      [(r.pins>>2)&1,r.pins&1,sample?r.rx&1:(r.value>>1)&1,sample?s.rx&1:(s.value>>1)&1];
  });
  const focus=position-left, cx=cell*(focus+.5);
  drawing+='<path d="M'+cx+' 0v180" stroke="#eafffa" stroke-dasharray="3 3"/>';
  for(let k=0;k<4;k++){
    const y=x=>k*45+(raw[x][k]?11:34);
    const path=raw.map((_,x)=>(x?' V'+y(x):'M0 '+y(x))+' H'+(x+1)*cell).join('');
    drawing+='<path d="'+path+'" fill="none" stroke="'+colors[k]+'" stroke-width="2"/>'+
      '<circle cx="'+cx+'" cy="'+y(focus)+'" r="4" fill="'+colors[k]+'" stroke="#0b252e"/>';
  }
  $('graph').setAttribute('viewBox','0 0 '+width+' 180');
  $('graph').innerHTML=drawing;
  $('scale').innerHTML=scale;
}
programs.forEach(compile);
changes.forEach((id,i)=>$(id).onclick=()=>{variant=i;pattern=4;render();});
for(let i=0;i<4;i++)$('case'+i).onclick=()=>selectPattern(i);
$('vela').onclick=()=>{task=records.vela;variant=1;pattern=4;render();};
$('reed').onclick=()=>{task=records.reed;variant=0;pattern=3;render();};
$('stimulus').onchange=()=>selectPattern(Number($('stimulus').value));
$('clock').oninput=()=>seek(Number($('clock').value));
$('graph').onclick=event=>{
  const box=$('graph').getBoundingClientRect();
  seek(left+Math.min(count-1,Math.floor(count*(event.clientX-box.left)/box.width)));
};
window.addEventListener('resize',()=>seek(position));
render();
