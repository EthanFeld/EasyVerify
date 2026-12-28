'use strict';
// Prove the whole wrapper's one-step relation. Names only propose a
// correspondence. The solver must prove every D input and public output.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync,spawnSync}=require('node:child_process');
const {hashes,sha256}=require('./fetch');
const top='tt_um_easyverify',lib='sg13cmos5l_stdcell_typ_1p20V_25C.lib';
const ports={clk:1,ena:1,rst_n:1,ui_in:8,uio_in:8,uo_out:-8,uio_out:-8,uio_oe:-8};

function cut(mod,mapped,routed=false){
  const routing=routed?require('./routed').audit(mod):null;
  const clocks=[],resets=[];
  assert.deepEqual(Object.keys(mod.ports).sort(),Object.keys(ports).sort());
  for(const [name,width] of Object.entries(ports)){
    const port=mod.ports[name];
    assert.equal(port.direction,width>0?'input':'output');
    assert.equal(port.bits.length,Math.abs(width));
  }
  const regs=new Map(),named=new Map();
  for(const [name,v] of Object.entries(mod.cells)){
    const {CLK,D,Q,RESET_B}=v.connections;
    for(const pins of Object.values(v.connections))
      assert(pins.every(b=>Number.isInteger(b)||b==='1'||b==='0'),'unknown bit in '+name);
    if(v.type==='$scopeinfo'){delete mod.cells[name];continue;}
    v.attributes={};
    if(mapped){
      assert(v.type.startsWith('sg13cmos5l_'),'unexpected cell '+v.type);
      if(v.type!=='sg13cmos5l_dfrbpq_1')continue;
      // Pinned Liberty function. Rising edge, active-low reset disabled.
      if(routed){
        clocks.push(CLK[0]);
        resets.push(RESET_B[0]);
      }else assert.deepEqual(RESET_B,['1'],'unexpected asynchronous reset');
      assert.equal(Q.length,1);
    }else{
      if(v.type!=='$dff')continue;
      assert.equal(parseInt(v.parameters.CLK_POLARITY,2),1);
    }
    if(!routed)assert.deepEqual(CLK,mod.ports.clk.bits,'unexpected clock');
    assert.equal(D.length,Q.length);
    Q.forEach((q,i)=>{
      assert(Number.isInteger(q)&&!regs.has(q),'bad Q driver');
      regs.set(q,{q,d:D[i],names:[],cell:name,bit:i});
    });
    delete mod.cells[name];
  }
  // The AIG writer will also reject any other surviving state elements.
  assert(regs.size>6000,'missing program or burst memory');
  for(const [name,net] of Object.entries(mod.netnames)){
    assert(!net.attributes?.init,'unsupported initialized register');
    if(net.hide_name)continue;
    net.bits.forEach((b,i)=>{
      if(regs.has(b)){
        // OpenROAD writes individual bus bits as escaped scalar names.
        const key=routed&&net.bits.length===1&&/\[\d+\]$/.test(name)?name:name+'['+i+']';
        regs.get(b).names.push(key);
        named.set(key,b);
      }
    });
  }
  mod.attributes={};
  mod.netnames={};
  mod.ports.ev_state={direction:'input',bits:[...regs.keys()]};
  mod.ports.ev_next={direction:'output',bits:[...regs.values()].map(r=>r.d)};
  if(routed){
    assert.equal(clocks.length,regs.size);
    mod.ports.ev_clocks={direction:'output',bits:clocks};
    mod.ports.ev_resets={direction:'output',bits:resets};
  }
  return {mod,regs,named,routing};
}

// Some Yosys versions replicate a six-bit PC to address the RAM. Identify
// each copy by its fanout to the lane's memory multiplexers. A wrong guess
// fails the proof. Every replica gets a separate next-state comparison.
function replicas(g,m,unmatched){
  const groups=new Map();
  for(const r of unmatched){
    const hit=r.names.map(n=>/^(.*)\[(\d+)\]$/.exec(n)).find(Boolean);
    assert(hit,'unidentified mapped register '+r.cell);
    const [,group,i]=hit;
    if(!groups.has(group))groups.set(group,new Map());
    groups.get(group).set(Number(i),r);
  }
  const map=new Map();
  for(const [group,bits] of groups){
    assert.deepEqual([...bits.keys()].sort(),[0,1,2,3,4,5],'unexpected replica '+group);
    const neighbors=new Set();
    const pins=new Set(Array.from(bits.values(),v=>v.q));
    for(const cell of Object.values(m.mod.cells)){
      const wires=Object.values(cell.connections).flat();
      if(wires.some(w=>pins.has(w)))for(const w of wires)neighbors.add(w);
    }
    const lanes=new Set();
    for(const [name,q] of m.named){
      const hit=/^(lane_[ab])\.mem\[/.exec(name);
      if(hit&&neighbors.has(q))lanes.add(hit[1]);
    }
    assert.equal(lanes.size,1,'ambiguous address bank for '+group);
    for(const [i,r] of bits)map.set(r.q,g.named.get([...lanes][0]+'.pc['+i+']'));
  }
  return map;
}

function join(g,m){
  const order=[...g.regs.keys()];
  const index=new Map(order.map((b,i)=>[b,i]));
  const match=r=>r.names.map(n=>g.named.get(n)).find(b=>b!==undefined);
  const regs=[...m.regs.values()];
  const identify=m.routing?require('./routed').replicas:replicas;
  const copies=identify(g,m,regs.filter(r=>match(r)===undefined));
  let extra=0;
  const rows=regs.map(r=>{
    const b=match(r)??copies.get(r.q);
    assert(index.has(b),'missing match for '+r.names.join(','));
    const i=index.get(b);
    const replica=copies.has(r.q)?extra++:null;
    return {mapped:r.cell,q:r.names,rtl:g.regs.get(b).names,i,replica};
  });
  const used=new Set(rows.map(r=>r.i));
  assert.equal(used.size+extra,regs.length,'unexpected alias');
  // Gold-only state is symbolic and independent. Its effects on the live
  // next state and on every public bit must be proved irrelevant.
  const missing=order.filter((b,i)=>!used.has(i)).map(b=>g.regs.get(b).names);
  for(const aliases of missing)assert(aliases.some(n=>
    /^lane_b\.(?:(?:oe|value)\[[23]\]|mem\[\d+\]\[2[45]\])$/.test(n)),
    'unaccounted RTL state '+aliases.join(','));
  const target='lane_b.rx[0]';
  const bit=rows.findIndex(r=>r.rtl.includes(target));
  assert(bit>=0,'missing mutation site');
  const width=n=>'['+(n-1)+':0]';
  const vector=fn=>'{\n    '+rows.map(fn).reverse().join(',\n    ')+'\n  }';
  const state=vector(r=>r.replica===null?'state['+r.i+']':
    '(rst_n ? state['+r.i+'] : spare['+r.replica+'])');
  const expected=vector(r=>'a['+r.i+']');
  const model=[
    'module joint(input '+width(order.length)+' state,',
    ...(extra?['  input '+width(extra)+' spare,']:[]),
    '  input [7:0] ui_in, uio_in, input clk, rst_n, ena, output mismatch);',
    '  wire [23:0] p, q;',
    '  wire '+width(order.length)+' a;',
    '  wire '+width(regs.length)+' b, expected, present;',
    ...(m.routing?['  wire '+width(regs.length)+' clocks, resets;']:[]),
    '  assign present = '+state+';',
    '  assign expected = '+expected+';',
    '  gold g(.ev_state(state), .ev_next(a), .clk(clk), .ena(ena), .rst_n(rst_n),',
    '    .ui_in(ui_in), .uio_in(uio_in), .uo_out(p[7:0]), .uio_out(p[15:8]), .uio_oe(p[23:16]));',
    '  gate m(.ev_state(present), .ev_next(b), .clk(clk), .ena(ena), .rst_n(rst_n),',
    ...(m.routing?['    .ev_clocks(clocks), .ev_resets(resets),']:[]),
    '    .ui_in(ui_in), .uio_in(uio_in), .uo_out(q[7:0]), .uio_out(q[15:8]), .uio_oe(q[23:16]));',
    '  assign mismatch = (p != q) || (b != expected)'+
      (m.routing?' || (clocks != {'+regs.length+'{clk}}) || !(&resets)':'')+';',
    '  // A separate negative control forces the D input of lane B RX bit zero low.',
    '  (* keep *) wire target_d = b['+bit+'];',
    '  (* keep *) wire expected_d = expected['+bit+'];',
    '  (* keep *) wire stuck_mismatch = (p != q) || ('+vector((_,j)=>j===bit?"1'b0":'b['+j+']')+' != expected);',
    'endmodule',''
  ].join('\n');
  // Lane B is idle with RX=1 in paired mode. A low D pin loses the bit.
  // This explicit local witness keeps SAT work separate from the theorem.
  const pair=index.get(g.named.get('paired[0]'));
  assert(Number.isInteger(pair));
  const initial=(1n<<BigInt(pair))|(1n<<BigInt(rows[bit].i));
  const fixture=order.length+"'h"+initial.toString(16);
  return {model,rows,missing,fixture,stats:{rtlBits:order.length,mappedBits:regs.length,
    replicas:extra,unmatchedRtlBits:missing.length,outputs:24,mutation:target}};
}

const lower=[
  'read_verilog ev_core.v tt_um_easyverify.v',
  'prep -flatten -top '+top,'memory_map','opt -full','dffunmap','opt_clean',
  'check -assert','write_json gold.json',
  'design -reset','read_liberty -lib -ignore_miss_func '+lib,
  'read_verilog netlist.v','hierarchy -top '+top+' -check',
  'check -assert','write_json raw.json',''
].join('\n');
const proveScript=(fixture,spare)=>[
  'read_liberty -ignore_miss_func '+lib,'read_json cut.json','read_verilog joint.v',
  'hierarchy -top joint -check','flatten -noscopeinfo','opt_clean',
  'check -assert',
  'sat -falsify -prove stuck_mismatch 0 -set mismatch 0 -set rst_n 1 -set ena 1 '+
    '-set state '+fixture+(spare?' -set spare 0':'')+' -set ui_in 0 -set uio_in 0 -set clk 0 '+
    '-show expected_d,target_d,stuck_mismatch,mismatch -dump_json stuck.json',
  'techmap','opt_clean','aigmap','opt_clean','check -assert',
  'write_aiger -symbols joint.aig',''
].join('\n');

function toolOptions(dir){
  const env={...process.env};
  if(process.platform==='win32'){
    const key=Object.keys(env).find(k=>k.toLowerCase()==='path');
    const bin=env[key].split(';').find(p=>p&&fs.existsSync(path.join(p,'yosys.exe')));
    if(bin)env[key]=[bin,path.resolve(bin,'../lib'),env[key]].join(';');
  }
  return {cwd:dir,env,timeout:360000,windowsHide:true,encoding:'utf8',maxBuffer:8*1024*1024};
}
function prove(dir,{routed=false}={}){
  const opts=toolOptions(dir);
  const save=(name,data)=>fs.writeFileSync(path.join(dir,name),data);
  const read=name=>fs.readFileSync(path.join(dir,name));
  const yosys=(name,script)=>{
    save(name+'.ys',script);
    const fd=fs.openSync(path.join(dir,name+'.log'),'w');
    try{execFileSync('yosys',['-Q','-s',name+'.ys'],{...opts,stdio:['ignore',fd,fd]});}
    finally{fs.closeSync(fd);}
  };
  assert.equal(sha256(read(lib)),hashes['lib/'+lib],'mapped proof needs pinned Liberty');
  const netlistSha256=sha256(read('netlist.v'));
  if(routed)assert.equal(netlistSha256,require('./index').frozenRoute,'wrong routed netlist');
  yosys('extract',lower);
  const gold=cut(JSON.parse(read('gold.json')).modules[top],false);
  const gate=cut(JSON.parse(read('raw.json')).modules[top],true,routed);
  const {model,rows,missing,fixture,stats}=join(gold,gate);
  if(routed){
    save('paths.json',JSON.stringify(gate.routing.paths)+'\n');
    Object.assign(stats,gate.routing.stats);
  }
  save('registers.json',JSON.stringify({rows,missing})+'\n');
  save('cut.json',JSON.stringify({modules:{gold:gold.mod,gate:gate.mod}}));
  save('joint.v',model);
  yosys('equivalence',proveScript(fixture,stats.replicas));
  const witness=JSON.parse(read('stuck.json'));
  for(const name of ['target_d','expected_d','stuck_mismatch','mismatch']){
    const row=witness.signal.find(s=>s.name===name);
    assert.equal(row?.wave[0],name==='mismatch'?'0':'1','invalid negative control '+name);
  }
  const solver=solveAig(dir,stats);
  return {...stats,netlistSha256,...solver,stuckDetected:true};
}

function solveAig(dir,stats){
  const opts=toolOptions(dir);
  const save=(name,data)=>fs.writeFileSync(path.join(dir,name),data);
  const aig=fs.readFileSync(path.join(dir,'joint.aig'));
  if(stats.aigSha256)assert.equal(sha256(aig),stats.aigSha256,'stored miter digest mismatch');
  const header=aig.subarray(0,aig.indexOf(10)).toString().split(' ');
  assert.equal(header[0],'aig');
  assert.equal(+header[2],stats.rtlBits+stats.replicas+19);
  assert.deepEqual(header.slice(3,5),['0','1'],'expected a combinational miter with one output');
  assert(aig.includes(Buffer.from('\no0 mismatch\n')),'missing miter output');
  const commands='read_aiger joint.aig; print_stats; iprove';
  save('proof.abc',commands+'\n');
  for(const abc of ['yosys-abc','berkeley-abc']){
    const result=spawnSync(abc,['-s','-c',commands],opts);
    if(result.error?.code==='ENOENT')continue;
    if(result.error)throw result.error;
    save('proof.log',result.stdout+result.stderr);
    assert.equal(result.status,0,'ABC failed');
    assert.match(result.stdout,/^UNSATISFIABLE\b/m,'gate equivalence unproved. See gates/proof.log');
    return {aigSha256:sha256(aig),verdict:'UNSAT'};
  }
  throw Error('Need yosys-abc or berkeley-abc on PATH');
}
module.exports={prove,cut,join,solveAig};
