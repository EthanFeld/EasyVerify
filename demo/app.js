const {assemble,listing}=require('./isa');
const {optimize}=require('./optimizer');
const {check}=require('./check');
const {simulate}=require('./sim');
const {reschedule}=require('./reschedule');
const {prepare}=require('./quick');
const $=id=>document.getElementById(id);
const names={rz:'Return to zero',spi:'SPI',uart:'UART',i2c:'I²C',pulse:'Pulse',burst:'Burst'};
const examplesOrder=[...new Set([...Object.keys(names),...Object.keys(examples)])].filter(k=>k in examples);
const hex=(n,width=2)=>n.toString(16).toUpperCase().padStart(width,'0');
const labels=['Expanded','Peephole','Search','Compact'];
let which, images=null, trace=null;
let first=0, end=0;
const wire={};
for(let mode=0;mode<4;mode++){
  const idle=mode>>1, phase=mode&1;
  wire['spi-mode'+mode]={
    name:'SPI mode '+mode,
    lanes:['MOSI','SCLK','/CS','MISO'], input:3,
    hint:'5 MHz · CPOL '+idle+' · CPHA '+phase+'. Clock idles '+(idle?'high':'low')+
      '. Capture on the '+(idle===phase?'rising':'falling')+' edge. Change TX to compare MOSI and MISO.',
    description:'MISO supplies 0x96 MSB first. The core samples two clocks after each capture edge.',
    read(t){
      // One tick to the peer response, then two input synchronizer stages.
      const bit=Math.floor((t-(phase?12:6)-3)/12);
      return bit<0||bit>=8 ? 0 : ((0x96>>(7-bit))&1)<<3;
    }
  };
}
for(const rate of [115200,9600]){
  const n=Math.round(60000000/rate);
  wire['uart-tx-'+rate]={
    name:'UART TX '+rate, lanes:['TX','P1','P2','P3'],
    hint:'8N1 · '+n+' clocks per bit. P0 sends one idle bit, a start bit, eight data bits LSB first and a stop bit.',
    description:'Edit TX hex to change the transmitted byte. HALT holds P0 high.',read:()=>0
  };
  wire['uart-rx-'+rate]={
    name:'UART RX '+rate, lanes:['P0','RXD','P2','P3'], input:1, reverse:true,
    hint:'8N1 · P1 receives a byte. Try input 0000 to trigger the idle timeout. TX is unused.',
    description:'RXD sends 0x96 LSB first. The host reverses the raw RX bits after the stop check.',
    read(t){
      const bit=Math.floor((t-2)/n)-1;
      return bit<0||bit>8 ? 2 : bit===0 ? 0 : ((0x96>>(bit-1))&1)<<1;
    }
  };
}
wire.jtag={
  name:'JTAG USER1',lanes:['TDI','TCK','TMS','TDO'],input:3,reverse:true,
  hint:'5 MHz · Reset the TAP, select USER1 through a six-bit instruction scan, exchange TX with an eight-bit register and return to Idle.',
  description:'TDO shifts out IR capture 0x01 and data 0x4B LSB first. Only the eight data bits enter RX.',
  read(t){
    // TDO reaches the core three clocks after falling TCK. Pull high outside shifts.
    const slot=Math.floor((t-3)/12);
    if(slot>=10&&slot<16)return ((1>>(slot-10))&1)<<3;
    if(slot>=21&&slot<29)return ((0x4b>>(slot-21))&1)<<3;
    return 8;
  }
};
wire.ws2812={
  name:'WS2812B pixel',lanes:['DIN','P1','P2','P3'],
  hint:'800 kbit/s · One pixel, green first. TX sets green. Red is 0x26 and blue is 0xC9 in this image. Each reset holds DIN low for 307.2 µs.',
  description:'DIN encodes 0 with a 300 ns high pulse and 1 with a 633 ns high pulse. Zoom in to inspect the 24 bits.',
  read:()=>0
};
for(const [id,info] of Object.entries(wire)){
  const option=document.createElement('option');
  option.value=id;
  option.textContent=info.name;
  $('protocol').append(option);
}
$('protocol').onchange=()=>preset($('protocol').value);
const buttons={};
function preset(name){
  which=name;
  for(const [id,b] of Object.entries(buttons))b.setAttribute('aria-pressed',String(id===name));
  const task=tasks.find(t=>t.id===name);
  const program=wire[name];
  $('protocol').value=program?name:'';
  $('protocol').classList.toggle('active',!!program);
  $('task').value=task?name:'';
  $('title').textContent=(task?task.name:program?program.name:names[name]||name)+' assembly';
  $('source').value=task?task.source:program?protocols[name]:examples[name];
  $('source').scrollTop=0;
  $('tx').value=name==='i2c'?'A0':'A5';
  $('pins').value='auto';
  $('view').value='Compact';
  $('hint').textContent=task?task.description:program?program.hint:name==='i2c'?'This address probe checks ACK and clock stretching. See protocols/i2c in the source archive for six linked read, write and combined transfers.':name==='rz'?'Compare Peephole and Search in the machine code menu. Moving the TX rotation lets one two-word loop cover all eight bits.':'Use the input menu to force four constant pin levels. Bit 0 is P0. Press Ctrl + Enter to run edits.';
  run();
}
for(const task of tasks){
  const item=document.createElement('option');
  item.textContent=task.id+' · '+task.name;
  item.value=task.id;
  $('task').append(item);
}
$('task').onchange=()=>preset($('task').value);
for(const name of examplesOrder){
  const el=document.createElement('button');
  el.textContent=names[name]||name;
  el.onclick=()=>preset(name);
  $('examples').append(el);
  buttons[name]=el;
}
for(let i=0;i<16;i++){
  const item=document.createElement('option');
  item.textContent=i.toString(2).padStart(4,'0');
  item.value=String(i);
  $('pins').append(item);
}
function stimulus(){
  const option=$('pins').value;
  if(option!=='auto')return [()=>Number(option),'P3 through P0 held at '+Number(option).toString(2).padStart(4,'0')+'.'];
  if(wire[which])return [wire[which].read,wire[which].description];
  if(which==='spi')return [t=>t<6||t>=102?0:((0x96>>(7-Math.floor((t-6)/12)))&1)<<3,'P3 provides 0x96 MSB first, one bit every 12 clocks from cycle 6.'];
  if(which==='pulse')return [t=>t<15?8:12,'P2 rises on cycle 15 with P3 high to request a long pulse.'];
  if(which==='i2c')return [()=>2,'P1 is sampled high and P0 low for an ACK. Set inputs to 0000 to force a clock timeout.'];
  if(which==='burst')return [t=>((0xB2>>(Math.floor(t/12)%8))&1)<<2,'P2 sends 0xB2 LSB first on repeat, one bit every 12 clocks.'];
  if(which==='T05'||which==='T08')return [t=>t%4<2?8:0,'P3 grants readiness for two clocks out of four.'];
  if(which==='T06')return [t=>(t%4<2?4:0)|(Math.floor(t/5)&1),'P2 alternates between acknowledgment and release every two clocks. P0 changes every five clocks.'];
  if(which==='T09')return [t=>t<9?0:8,'P3 wakes the program on cycle 9.'];
  if(which==='T12')return [t=>t>=22&&t%4>=2?4:0,'P2 rises on cycle 22, selects the grant path and toggles every two clocks.'];
  if(which.startsWith('T'))return [t=>Math.floor(t/3)*5&15,'P3–P0 cycle through all 16 input patterns, changing every three clocks.'];
  return [()=>0,'All input samples are low.'];
}
function clear(msg){
  trace=images=null;
  $('inspect').hidden=true;
  $('result').hidden=true;
  $('error').textContent=msg;
  $('error').hidden=!msg;
}
function showListing(){
  if(!images)return;
  const selected=$('view').value;
  $('listing').textContent=listing(images[selected]);
  $('listing').scrollTop=$('listing').scrollLeft=0;
  for(const row of $('stats').children)row.setAttribute('aria-pressed',String(row.value===selected));
}
function run(){
  try{
    const str=$('tx').value.trim();
    if(!/^(0x)?[0-9a-f]{1,2}$/i.test(str))throw Error('Use a TX byte from 00 to FF.');
    const tx=parseInt(str,16);
    const src=assemble($('source').value);
    if(src.length>160)throw Error('Browser demo limit of 160 expanded words exceeded. Use the command line for larger inputs.');
    const local=optimize(src,'peephole').words;
    const search=optimize(src,'search').words;
    const {words:best,proof}=reschedule(src);
    const quick=prepare(src);
    for(const candidate of [local,search,best]){
      const detailed=check(src,candidate),fast=quick(candidate);
      for(const field of ['blocks','records']){
        if(detailed[field]!==fast[field]||detailed[field]!==proof[field])throw Error('Equivalence reports disagree.');
      }
    }
    images={Expanded:src,Peephole:local,Search:search,Compact:best};
    const [read,description]=stimulus();
    const a=simulate(src,tx,read,200000);
    trace=simulate(best,tx,read,200000);
    if(trace.cycles!==a.cycles||trace.fault!==a.fault||trace.txFinal!==a.txFinal||
      ['rx','oe','value'].some(k=>a[k].some((v,i)=>v!==trace[k][i])))throw Error('The two simulated traces diverged.');
    $('error').hidden=true;
    $('error').textContent='';
    $('inspect').hidden=$('result').hidden=false;
    $('status').textContent='✓ Both checks passed';
    $('stats').replaceChildren();
    for(const name of labels){
      const row=document.createElement('button');
      row.value=name;
      row.onclick=()=>{$('view').value=name;showListing();};
      row.className='stat';
      const n=images[name].length;
      row.innerHTML='<span>'+name+'</span><span class="track"><i class="bar" style="width:'+100*n/src.length+'%"></i></span><b>'+n+'</b>';
      $('stats').append(row);
    }
    $('saving').textContent=(100*(1-best.length/src.length)).toFixed(1)+'% smaller · '+(src.length-best.length)*4+' bytes saved';
    $('scope').textContent=proof.blocks+' basic block'+(proof.blocks===1?'':'s')+' · '+proof.records+' symbolic records · '+(best.length<=64?best.length+' of 64 words used':'Exceeds the 64-word core');
    $('summary').textContent=trace.cycles.toLocaleString('en-US')+' clocks · RX 0x'+hex(trace.rx.at(-1))+' · '+(trace.fault?'WAIT TIMEOUT':'HALT');
    if(wire[which]?.reverse&&!trace.fault){
      const reversed=trace.rx.at(-1).toString(2).padStart(8,'0').split('').reverse().join('');
      $('summary').textContent+=' · Decoded 0x'+hex(parseInt(reversed,2));
    }
    $('summary').classList.toggle('warn',trace.fault);
    $('stimulus').textContent=description+(wire[which]?.input!==undefined?' Blue shows synchronized input.':'')+
      ' Gray dashes show released pins. Both programs produce this trace.';
    $('zoom').hidden=which!=='ws2812'||$('source').value.replaceAll('\r','')!==protocols.ws2812.replaceAll('\r','');
    showListing();
    setWindow(!$('zoom').hidden);
  }catch(e){clear(e.message);}
}
function setWindow(pixelData){
  first=pixelData?18432:0;
  end=pixelData?first+24*75:trace.cycles;
  $('zoom').textContent=pixelData?'Show full frame':'Zoom to 24 bits';
  $('cursor').min=first;
  $('cursor').max=end-1;
  $('cursor').value=first;
  draw();
}
$('zoom').onclick=()=>setWindow(first===0);
function draw(){
  if(!trace)return;
  const canvas=$('wave'),ctx=canvas.getContext('2d');
  const width=canvas.clientWidth,height=canvas.clientHeight,dpr=window.devicePixelRatio||1;
  canvas.width=Math.floor(width*dpr);canvas.height=Math.floor(height*dpr);
  ctx.scale(dpr,dpr);
  const n=end-first, t=Number($('cursor').value);
  const x=i=>50+(width-72)*(i-first)/n;
  ctx.font='12px Consolas, monospace';
  ctx.textBaseline='middle';
  ctx.textAlign='center';
  const count=Math.min(n,Math.max(2,Math.floor(width/110)));
  for(let i=0;i<=count;i++){
    const k=first+Math.round(n*i/count);
    ctx.fillStyle='#e1e9ee';
    ctx.fillRect(x(k),6,1,191);
    ctx.fillStyle='#536b7c';
    ctx.fillText(k,x(k),211);
  }
  function state(row,i){
    if(row<4)return (trace.oe[i]>>row)&1?(trace.value[i]>>row)&1:
      row===wire[which]?.input?(trace.pins[i]>>row)&1:2;
    return (row===4?trace.oe:trace.rx)[i];
  }
  for(let row=0;row<6;row++){
    const y=21+row*32;
    ctx.fillStyle='#274153';ctx.textAlign='left';
    ctx.fillText(wire[which]?.lanes[row]||['P0','P1','P2','P3','OE','RX'][row],3,y);
    ctx.textAlign='center';
    let start=first, prev=2;
    while(start<first+n){
      const v=state(row,start);
      let end=start+1;
      while(end<first+n && state(row,end)===v)end++;
      const a=x(start),b=x(end);
      if(row<4){
        const level=bit=>y+(bit===2?0:bit===1?-9:9);
        ctx.lineWidth=1.8;
        ctx.strokeStyle=v===2?'#9bafbc':row===wire[which]?.input?'#245cb3':'#006b60';
        ctx.setLineDash(v===2?[4,4]:[]);
        ctx.beginPath();
        ctx.moveTo(a,level(start===first?v:prev));ctx.lineTo(a,level(v));ctx.lineTo(b,level(v));ctx.stroke();
        ctx.setLineDash([]);
      }else{
        ctx.fillStyle=row===4?'#e8eff6':'#dff4ef';
        ctx.fillRect(a,y-10,Math.max(.5,b-a-1),20);
        ctx.fillStyle='#244962';
        if(b-a>25)ctx.fillText(hex(v,row===4?1:2),(a+b)/2,y);
      }
      prev=v;start=end;
    }
  }
  ctx.fillStyle='#ce6400';
  ctx.fillRect(x(t+.5)-.75,5,1.5,192);
  $('readout').textContent='Cycle '+t+'    IN 0x'+hex(trace.pins[t],1)+'    VALUE 0x'+hex(trace.value[t],1)+'    OE 0x'+hex(trace.oe[t],1)+'    RX 0x'+hex(trace.rx[t]);
}
$('wave').onpointermove=e=>{
  if(!trace)return;
  const f=(e.offsetX-50)/($('wave').clientWidth-72);
  $('cursor').value=Math.max(first,Math.min(end-1,first+Math.floor(f*(end-first))));
  draw();
};
$('cursor').oninput=draw;
$('run').onclick=run;
$('view').onchange=showListing;
$('reset').onclick=()=>preset(which);
$('pins').onchange=run;
$('tx').onchange=run;
$('source').oninput=()=>clear('Assembly changed. Choose Optimize & check to update the results.');
$('source').onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();run();}};
window.addEventListener('resize',draw);
preset('T10');
function searchTimings(){
  const panel=$('tunedListing'),results=$('frontier');
  panel.hidden=true;
  results.replaceChildren();
  try{
    if($('lag').value==='')throw Error('Enter an integer from 0 to 15.');
    const latestValid=Number($('lag').value);
    if(!Number.isInteger(latestValid)||latestValid<0||latestValid>15)throw Error('Enter an integer from 0 to 15.');
    const result=require('./tune').tune({...defaultContract,latestValid});
    $('feasible').textContent=result.legal+' schedules fit. Choose a result to inspect its code.';
    for(const x of result.frontier){
      const button=document.createElement('button');
      button.textContent=x.size+' words  /  '+(x.rateHz/1e6).toFixed(2)+' MHz  /  '+x.cycles+' clocks per byte frame';
      button.onclick=()=>{
        panel.hidden=false;
        panel.textContent='Low '+x.low+' clocks, high '+x.high+' clocks, sample '+x.offset+
          ' clocks after the rising edge.\n'+listing(x.words);
      };
      results.append(button);
    }
  }catch(e){$('feasible').textContent=e.message;}
}
$('tune').onclick=searchTimings;
$('lag').onchange=searchTimings;
$('lag').value='5';
searchTimings();
