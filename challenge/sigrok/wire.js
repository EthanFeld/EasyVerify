'use strict';
// Logic-level transaction fixtures include both participants. One tick is
// one device clock. All counts below refer to the bus before the final HALT.
function waveform(c) {
  const runs=[];
  function put(n,v) {
    if(!Number.isSafeInteger(n)||n<1||!Number.isInteger(v)||v<0||v>15) throw Error('bad run '+[n,v]);
    if(runs.at(-1)?.[1]===v) runs.at(-1)[0]+=n;
    else runs.push([n,v]);
  }
  const options={...c.options};
  let {rate,map}=c;
  if(c.bus==='spi') {
    map=[0,1,2,3]; rate=8000000;
    const {cpol=0,cpha=0,cs_polarity}=options.spi||{};
    const cs=cs_polarity==='active-high'?8:0;
    put(8,(8^cs)|cpol);
    c.frames.forEach((frame,f)=>{
      let lines=cs;
      put(4,cs|cpol);
      frame.forEach((a,j)=>{
        const b=c.miso?.[f]?.[j]??0;
        for(let i=7;i>=0;i--){
          lines=cs|((a>>i&1)<<2)|((b>>i&1)<<1);
          put(4,lines|(cpol^cpha));
          put(4,lines|(cpol^cpha^1));
        }
      });
      put(4,lines|cpol); put(8,(8^cs)|cpol);
    });
  } else if(c.bus==='i2c'){
    map=[0,1]; rate=800000;
    put(8,3);
    c.frames.forEach((frame,f)=>{
      if(f){put(4,0);if(!c.repeated){put(4,1);put(4,3);}put(4,2);put(4,3);}
      put(4,1);
      function clock(bit){put(4,bit<<1);put(4,(bit<<1)|1);}
      frame.forEach((byte,j)=>{
        for(let i=7;i>=0;i--) clock(byte>>i&1);
        clock(j===frame.length-1 ? frame[0]&1 : 0);
      });
      put(4,0);
    });
    put(4,1);put(8,3);
  } else if(c.bus==='uart'){
    const {baud=115200,parity='none',data=8,stop=1}=c;
    map=[0]; rate=baud*16;
    options.uart={baudrate:baud,parity,data_bits:data,stop_bits:stop,...options.uart};
    put(32,1);
    for(const frame of c.frames){
      if(c.breakBits){put(16*c.breakBits,0);put(16*c.markBits,1);}
      for(const byte of frame){
        put(16,0);
        let p=Number(parity==='odd');
        for(let i=0;i<data;i++){const b=byte>>i&1; put(16,b);p^=b;}
        if(parity!=='none')put(16,p);
        put(16*stop,1);
      }
    }
    put(16*48,1);
  } else if(c.bus==='onewire'){
    map=[0]; rate=1000000;
    put(20,1); put(500,0); put(30,1); put(120,0); put(360,1);
    for(const b of c.frames.flat())for(let i=0;i<8;i++){
      const t=b>>i&1?6:60;
      put(t,0);put(70-t,1);
    }
  } else {
    for(const [n,v] of c.runs)put(n,v);
  }
  if(!Array.isArray(map)||!Number.isInteger(rate)||rate<1||rate>60000000)throw Error('bad sample configuration');
  return {...c,runs,map,rate,options};
}

function literal(runs) {
  const lines=[];
  for(let [n,v] of runs){
    for(;n>0 && lines.length<=512;n-=512)lines.push('step '+Math.min(512,n)+' '+v+' 15');
  }
  return lines.concat('halt').join('\n')+'\n';
}

// First row issues reset and presence. Later rows carry four slots each.
// The first TX bit selects the path through the synchronized P0 readback.
function oneWire(c){
  const rows=[1];
  for(const b of c.frames.flat())rows.push((b&15)<<1,(b>>4)<<1);
  let source='step 5 0 1 lsb 1\nbranch 0 1 reset\n';
  for(let i=0;i<4;i++){
    if(i)source+='step 6 0 1\n';
    source+='step 54 0 1 lsb 1\nstep '+(i===3?9:10)+' 1 1\n';
  }
  source+='halt\nreset:\nstep 14 1 1\nstep 500 0 1\nstep 30 1 1\nstep 120 0 1\nstep 359 1 1\nhalt\n';
  return {source,rows,pins:[0],mask:1,tail:0};
}

// Factor a common sampling grid into a byte serializer for one or two
// lanes. Paired mode maps the second copy's local P0 to physical P2.
function planes(c) {
  const gcd=(a,b)=>b?gcd(b,a%b):a;
  const width=c.runs.reduce((g,[n])=>gcd(g,n),0);
  const count=c.runs.reduce((sum,[n])=>sum+n,0)/width;
  if(width<2||count>512||width>512)throw Error('no serializer fit ('+count+' cells at '+width+' clocks)');
  const seq=c.runs.flatMap(([n,v])=>Array(n/width).fill(v));
  const pins=Array.from(new Set(c.map.filter(p=>p!=null)));
  while(seq.length%8)seq.push(seq.at(-1));
  const bytes=p=>Array.from({length:seq.length/8},(_,j)=>
    seq.slice(8*j,8*j+8).reduce((x,v,i)=>x|((v>>p&1)<<i),0));
  const source=('step '+width+' 0 1 lsb 1\n').repeat(7)+'step '+(width-1)+' 0 1 lsb 1\nhalt\n';
  const images=[];
  for(let i=0;i<pins.length;i+=2){
    const pair=pins.slice(i,i+2);
    images.push({source,pins:pair,mask:pair.length===2?5:1,rows:bytes(pair[0]),tail:(seq.length-count)*width,
      second:pair.length===2?bytes(pair[1]):null});
  }
  return images;
}
module.exports={waveform,literal,planes,oneWire};
