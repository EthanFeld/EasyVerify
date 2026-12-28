'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {compact,emit}=require('../../ev');
const {transaction,encode}=require('../usb');
const {build,rows}=require('.');
const {check,cases}=require('./oracle');
const {inspectRx,challenge}=require('./receive-test');
const root=path.resolve(__dirname,'../..');

function vectors(all){
  const good={kind:'IN',address:112,endpoint:4};
  const list=[{packet:good,peer:1},{packet:good,peer:3},{packet:good,peer:1}];
  for(const packet of cases(all)){
    if(packet.kind==='IN'&&packet.address===112&&packet.endpoint===4)continue;
    const reject=packet.kind==='IN'&&((packet.address===113&&packet.endpoint===4)||
      (packet.address===112&&packet.endpoint===5));
    list.push({packet,peer:reject?2:0});
  }
  return list;
}

function run(args){
  const all=args.includes('--all-rtl');
  assert(args.every(x=>['--all-rtl','--prove','--damage'].includes(x)),'unexpected argument');
  const parent=path.join(root,'out/stream');
  fs.mkdirSync(parent,{recursive:true});
  const dir=fs.mkdtempSync(path.join(parent,'run-'));
  console.log('Stream evidence',dir);
  const fw=build(dir);
  const fixed=compact(transaction(112,4).device).words;
  emit(path.join(dir,'fixed'),fixed);
  const params={RECEIVE:fw.receiver.length,FOLD:fw.fold.length,JUDGE:fw.judge.length};
  for(let i=0;i<8;i++)params['C'+i]=fw['c'+i].length;
  const list=vectors(all);
  const lines=list.map(({packet,peer})=>{
    const tx=rows(packet);
    assert(tx.length<=31);
    return [packet.kind==='IN'?5:16,peer,tx.length,...tx.map(x=>x.toString(16))].join(' ');
  });
  fs.writeFileSync(path.join(dir,'vectors.txt'),[list.length,...lines,''].join('\n'));
  function exec(program,args){
    try{
      const out=execFileSync(program,args,{cwd:dir,encoding:'utf8',windowsHide:true,
        timeout:all?3600000:args.includes('--damage')?1200000:600000});
      if(out.trim())console.log(out.trim());
    }catch(e){console.error(e.stdout);throw e;}
  }
  if(args.includes('--prove'))exec(process.execPath,[path.join(root,'formal/translation/prove.js'),'--batch',dir]);
  function bench(top,extra={}){
    exec('iverilog',['-g2012','-s',top,'-o',top+'.vvp',
      ...Object.entries({...params,...extra}).map(([k,n])=>'-P'+top+'.'+k+'='+n),
      ...['src/ev_core.v','src/tt_um_easyverify.v','protocols/target/tb_target.v',
        'protocols/stream/tb_receive.sv','protocols/stream/tb_stream.sv']
        .map(x=>path.relative(dir,path.join(root,x)).replaceAll('\\','/'))]);
    exec('vvp',[top+'.vvp']);
  }
  bench('tb_stream',{FRAMER:fw.frame.length,SERIAL:fw.serializer.length,DEVICE:fixed.length});
  const logs=fs.readFileSync(path.join(dir,'wire.txt'),'utf8').trim().split(/\r?\n/);
  const summary=inspect(list,logs);
  const receive=fs.readFileSync(path.join(dir,'receive-wire.txt'),'utf8').trim().split(/\r?\n/);
  const rxSummary=inspectRx(list,logs,receive);
  fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify({summary,packets:list,logs,rxSummary,receive},null,2)+'\n');
  console.log('PASS',summary,rxSummary);
  if(args.includes('--damage'))challenge(dir,list,logs,()=>bench('tb_receive'));
}

function inspect(list,logs){
  assert.equal(logs.length,list.length);
  const nak=encode([0,1,0,1,1,0,1,0]).join('');
  let finalStuff=0,peakStuff=0,bytes=0;
  for(const [i,{packet,peer}] of list.entries()){
    const fields=logs[i].split(' ');
    assert.equal(fields.length,4);
    const [wire,slots,response,commands]=fields;
    assert.equal(response,peer===1?nak:'-','device reply '+i);
    const damaged=peer===3;
    if(damaged)assert.throws(()=>check(packet,wire),/CRC residue/);
    let line='2',ones=0;
    const decoded=Array.from(wire.slice(0,-3),symbol=>{
      const bit=Number(line===symbol);
      line=symbol;
      if(ones===6){assert.equal(bit,0);ones=0;return 0;}
      ones=bit?ones+1:0;
      return 2+bit;
    });
    assert.equal(decoded.join(''),slots,'receiver disagrees '+i);
    const width=packet.kind==='IN'?5:16;
    const raw=decoded.filter(Boolean).map(x=>x-2);
    if(damaged){
      assert.deepEqual(raw.slice(0,27),check(packet,logs[0].split(' ')[0]).raw.slice(0,27));
    }else{
      const valid=check(packet,wire);
      assert.deepEqual(raw,valid.raw);
      finalStuff+=+valid.finalStuff;
      peakStuff=Math.max(peakStuff,valid.stuffed);
      bytes+=packet.payload?.length||0;
    }
    // Observe the serial feedback bus up to and including the stop pulse.
    // One division step per protected field bit. Drain the complemented
    // remainder, shifting in zeros during the last 5 or 16 requests.
    const pulses=commands.split(',').map(Number);
    assert.equal(pulses.length,raw.length-16+1);
    let state=(1<<width)-1;
    for(let k=0;k<raw.length-16;k++){
      const data=raw[16+k],suffix=k>=raw.length-16-width;
      const feedback=suffix?0:(state&1)^data;
      assert.equal(pulses[k],suffix?6:feedback?15:data?5:6,'command '+i+'/'+k);
      if(suffix)assert.equal(data,1^(state&1),'CRC readout '+i+'/'+k);
      const heard=feedback^Number(damaged&&k===0);
      state=(state>>>1)^(heard?(width===5?0x14:0xa001):0);
    }
    assert.equal(state,0);
    assert.equal(pulses.at(-1),28);
  }
  assert.equal(logs[0],logs[2],'recovery differs from clean launch');
  assert(finalStuff>0&&peakStuff>=10);
  return {valid:list.length-1,damaged:1,bytes,finalStuff,peakStuff};
}
if(require.main===module)run(process.argv.slice(2));
module.exports={vectors,inspect};
