'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {build}=require('./index');
const {hex}=require('../../../lib/isa');
const root=path.resolve(__dirname,'../../..');
const base=path.join(root,'out/usb-live/formal');
const {serializer,receiver}=build(base);

function prove(words,top,cwd,witnesses){
  fs.mkdirSync(cwd,{recursive:true});
  const core=fs.readFileSync(path.join(root,'src/ev_core.v'),'utf8');
  const port='output reg  [5:0]  pc';
  const mem='reg [31:0] mem [0:63];';
  if (!core.includes(port) || !core.includes(mem)) throw Error('unexpected RTL');
  const init=Array.from({length:64},(_,pc)=>'mem['+pc+"]=32'h"+hex(words[pc]??0)+';');
  const write=(file,data)=>fs.writeFileSync(path.join(cwd,file),data+'\n');
  // Initialize only program memory and expose the existing elapsed register
  // in an isolated copy. All execution logic is taken from the ASIC source.
  write('ev_core.v',core.replace(port,port+', output wire [15:0] progress')
    .replace(mem,mem+'\nassign progress=elapsed;\ninitial begin\n'+init.join('\n')+'\nend'));
  fs.copyFileSync(path.join(__dirname,top+'.sv'),path.join(cwd,top+'.sv'));
  write('proof.ys',[
    'read_verilog -sv ev_core.v '+top+'.sv',
    'prep -top '+top+' -flatten','memory_map','opt -full','check -assert',
    'sat -seq 1 -tempinduct -maxsteps 4 -verify -prove ok 1 -show-ports -dump_vcd failure.vcd',
    ...witnesses
  ].join('\n'));
  const env={...process.env};
  if (process.platform==='win32') {
    const key=Object.keys(env).find(k=>k.toLowerCase()==='path');
    const bin=env[key].split(';').find(d=>fs.existsSync(path.join(d,'yosys.exe')));
    if (bin) env[key]=[bin,path.resolve(bin,'../lib'),env[key]].join(';');
  }
  execFileSync('yosys',['-Q','-q','-l','proof.log','-s','proof.ys'],
    {cwd,env,timeout:90000,windowsHide:true});
}

if(serializer.length!==62 || receiver.length!==58)throw Error('update formal image mapping before changing layout');
prove(serializer,'serializer_formal',base,[
  // Reach both branches of the reference. High valid/data, except for
  // the first zero, produces six consecutive ones. Drop valid immediately
  // after the first symbol in a second run to exercise the release path.
  'sat -seq 322 -set noise 4 -set-at 42 noise 0 -prove-skip 321 -falsify -prove stuffed 0 -dump_vcd stuff.vcd',
  'sat -seq 205 -set noise 0 -set-at 21 noise 4 -prove-skip 204 -falsify -prove finished 0 -dump_vcd end.vcd'
]);
console.log('PASS serializer temporal induction, arbitrary serial bits and packet lengths, stuffing and EOP witnesses');
prove(receiver,'listener_formal',path.join(base,'listener'),[
  // K on the first search tick. Six ones require a gap, or finish
  // immediately after the first decoded zero to exercise EOP.
  'sat -seq 343 -set noise 3 -prove-skip 342 -falsify -prove stuffed 0 -dump_vcd stuff.vcd',
  'sat -seq 145 -set noise 1 -prove-skip 144 -falsify -prove finished 0 -dump_vcd end.vcd'
]);
console.log('PASS listener temporal induction, arbitrary encoded bits and packet lengths, stuff gap and EOP witnesses');
