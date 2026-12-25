'use strict';

// The recorder supplies lengths in clocks and a zero-based fault index.
// Both schedule bars share one scale. The lower strip spans the LED run.
module.exports = function chart({rev, led, uart, fault, good, frames, pixels}) {
  if (!/^[0-9a-f]{7,40}$/i.test(rev) ||
      ![led,uart,fault,good,frames,pixels].every(Number.isSafeInteger) ||
      Math.min(led,uart,frames,pixels) <= 0 || fault < 0 || fault >= led ||
      good < 0 || good >= frames || frames !== 4*pixels) {
    throw new RangeError('Expected an RGBW and UART trace summary');
  }

  const clocks = n => n.toLocaleString('en-US');
  const duration = n => (n/60).toLocaleString('en-US', {
    minimumFractionDigits:2, maximumFractionDigits:2
  }) + ' µs';
  const sum = led+uart, elapsed = Math.max(led,uart), saved = sum-elapsed;
  const percentage = (100*saved/sum).toFixed(1);
  const ink = '#112e40', secondary = '#4c6270', rule = '#cfdbdf';
  const green = '#006f62', blue = '#3156a0', rust = '#b03918';
  const left = 40, x0 = 198, end = 756, right = 920;
  const pos = t => x0+(end-x0)*t/sum;
  const strip = t => x0+(right-x0)*t/led;
  const fx = strip(fault);
  const title = 'One launch, '+frames+' bytes per lane';
  const desc = 'At 60 MHz, the two simulated schedules total '+clocks(sum)+
    ' clocks in sequence and '+clocks(elapsed)+' clocks together. '+
    'A UART stop error at zero-based clock '+clocks(fault)+' preserves '+good+
    ' received bytes. All '+pixels+' RGBW pixels finish in '+clocks(led)+' clocks.';

  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="704" viewBox="0 0 960 704" role="img" aria-labelledby="title desc">',
    '<title id="title">'+title+'</title>',
    '<desc id="desc">'+desc+'</desc>',
    '<rect width="960" height="704" fill="#fff"/>',
    '<g font-family="Arial, Helvetica, sans-serif" fill="'+ink+'">'
  ];
  function label(x,y,value,size=18,weight=400,fill=ink,anchor='start') {
    parts.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${value}</text>`);
  }
  function rect(x,y,width,height,fill) {
    parts.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`);
  }
  function line(x1,y1,x2,y2,stroke=rule,width=1) {
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}"/>`);
  }
  function bar(y,start,length,name,color) {
    const a = pos(start), b = pos(start+length);
    rect(a,y,b-a,42,color);
    label(a+16,y+28,name,18,700,'#fff');
    label(b-16,y+28,clocks(length),19,700,'#fff','end');
  }
  function row(y,name,note,total) {
    label(left,y-2,name,20,700);
    label(left,y+21,note,16,400,secondary);
    label(right,y-2,clocks(total),23,700,ink,'end');
    label(right,y+21,duration(total),17,400,secondary,'end');
  }

  // The small pulse mark matches the offline workbench.
  rect(left,25,32,32,green);
  parts.push('<path d="M44 46h6V35h7v11h6V35h5" stroke="#fff" stroke-width="2.4" fill="none"/>');
  label(82,48,'EasyVerify',21,700);
  label(right,47,'60 MHz nominal   ·   '+rev.slice(0,7),17,400,secondary,'end');
  label(left,105,title,40,700);
  label(left,141,'Drive '+pixels+' RGBW pixels while exchanging '+frames+
    ' UART bytes in each direction.',21,400,secondary);

  label(x0,188,'EXECUTION CLOCKS',15,700,secondary);
  label(right,188,'TOTAL',15,700,secondary,'end');
  row(225,'Sequential','Calculated sum',sum);
  bar(204,0,led,'RGBW',green);
  bar(204,led,uart,'UART',blue);
  row(320,'Concurrent','Pin simulation',elapsed);
  bar(274,0,led,'RGBW',green);
  bar(324,0,uart,'UART',blue);

  // The bracket endpoints use the same exact coordinates as the bars.
  const a = pos(elapsed), center = (a+end)/2;
  line(a,261,end,261,green,1.6);
  for (const x of [a,end]) line(x,255,x,267,green,1.6);
  label(center,311,percentage+'% less time',23,700,green,'middle');
  label(center,338,clocks(saved)+' clocks saved',17,400,secondary,'middle');
  line(left,398,right,398);

  label(left,441,'A UART fault leaves LED timing intact',29,700);
  label(left,474,'The receiver stops on byte '+(good+1)+
    '. The LED output matches the clean run clock for clock.',19,400,secondary);
  for (let i=0;i<=4;i++) {
    const t = led*i/4, x = strip(t);
    label(x,518,clocks(t)+(i===4 ? ' clocks' : ''),16,400,secondary,
      i===0 ? 'start' : i===4 ? 'end' : 'middle');
    line(x,524,x,532,secondary);
  }
  label(left,560,'RGBW pixel',19,700);
  rect(x0,532,right-x0,42,green);
  // Each pixel has exactly four 600-clock rows. Thin rules mark the
  // boundaries without introducing gaps in the continuous DIN stream.
  for (let i=0;i<pixels;i++) {
    if (i) line(strip(led*i/pixels),537,strip(led*i/pixels),569,'#6eb5aa');
    label(strip(led*(i+0.5)/pixels),560,i+1,17,700,'#fff','middle');
  }
  label(left,620,'UART RX',19,700);
  rect(x0,592,fx-x0,42,blue);
  label((x0+fx)/2,620,good+' bytes kept',17,700,'#fff','middle');
  line(fx,574,fx,637,rust,2);
  parts.push(`<circle cx="${fx}" cy="613" r="6" fill="${rust}" stroke="#fff" stroke-width="2"/>`);
  label(fx+17,620,'Low stop bit at clock '+clocks(fault)+' (zero-based)',18,700,rust);
  line(left,656,right,656);
  label(left,686,'Execution times exclude payload upload, result readback and the LED reset interval.',17,400,secondary);
  return parts.concat('</g>','</svg>','').join('\n');
};
