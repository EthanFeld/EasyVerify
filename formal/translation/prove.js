'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {root,run,work}=require('../../cluster/fabric/tools');
const {product,prelude}=require('./product');
const {compact,emit}=require('../../ev');
const digest=data=>require('node:crypto').createHash('sha256').update(data).digest('hex');
const from=f=>fs.readFileSync(f,'utf8');

function solve(dir,images,negative=false){
  const queries=new Map();
  for(const image of images){
    const {nodes,expanded,words}=product(image.source,image.bytes);
    const {name}=image;
    image.summary={name,expanded,words,obligations:nodes.length,
      sourceHash:digest(image.source),binaryHash:digest(image.bytes)};
    for(const {query,...state} of nodes){
      if(!queries.has(query))queries.set(query,[]);
      queries.get(query).push({name,...state});
    }
  }
  const filename=(negative?'mutants':'proof')+'.smt2';
  const script=['(set-logic QF_BV)',from(path.join(dir,'isa.smt2')),prelude];
  let n=0;
  for(const [query,states] of queries){
    script.push('; obligation '+(++n)+' '+JSON.stringify(states),query);
  }
  fs.writeFileSync(path.join(dir,filename),script.join('\n')+'\n');
  const results=run(dir,'z3','-smt2',filename).trim().split(/\s+/);
  assert.equal(results.length,2*queries.size,'missing solver answers');
  let i=0;
  const bad=new Set();
  for(const [query,states] of queries){
    assert.equal(results[i++],'sat','vacuous relation '+JSON.stringify(states[0]));
    const verdict=results[i++];
    if(verdict==='sat'){
      for(const state of states){
        const stem=negative?'mutant-'+state.name:'counterexample';
        const witness=query.replace('(pop 1)','(get-value (k P Q R L B C expected actual))\n(pop 1)');
        fs.writeFileSync(path.join(dir,stem+'.smt2'),script.slice(0,3).join('\n')+'\n'+witness+'\n');
        const model=run(dir,'z3','-smt2',stem+'.smt2');
        assert(/^sat\s+sat\s+\(/.test(model),'missing discrepancy model');
        const info=JSON.stringify(state)+'\n'+model;
        fs.writeFileSync(path.join(dir,stem+'.txt'),info);
        if(!negative)throw Error('translation mismatch, see '+path.join(dir,stem+'.txt')+'\n'+info);
        bad.add(state.name);
      }
    }else assert.equal(verdict,'unsat','indeterminate proof at '+JSON.stringify(states[0]));
  }
  if(negative)for(const {name} of images)assert(bad.has(name),'undetected mutant '+name);
  return queries.size;
}

function models(dir){
  for(const file of ['isa.sv','execute.vh'])fs.copyFileSync(path.join(__dirname,'core',file),path.join(dir,file));
  run(dir,'yosys','-q','-p','read_verilog -sv isa.sv; prep -top isa; check -assert; write_smt2 -stbv isa.smt2');
}
function compile(dir,name,source){
  const stem=path.join(dir,name.replace(/[^A-Za-z0-9_-]/g,'_'));
  fs.writeFileSync(stem+'.ev',source);
  const words=name.startsWith('protocols/i2c/')?
    require('../../protocols/i2c/build').compile(source):
    name.startsWith('ethernet-')?require('../../lib/isa').assemble(source):compact(source).words;
  emit(stem,words);
  return {name,source,bytes:fs.readFileSync(stem+'.bin')};
}
function corpus(dir){
  const rows=[];
  function walk(rel){
    for(const f of fs.readdirSync(path.join(root,rel),{withFileTypes:true})){
      const name=rel+'/'+f.name;
      if(f.isDirectory()&&!['out','node_modules'].includes(f.name))walk(name);
      if(f.isFile()&&name.endsWith('.ev'))rows.push(compile(dir,name,from(path.join(root,name))));
    }
  }
  for(const folder of ['examples','protocols','trial/firmware','fpga/tang20k/cluster'])walk(folder);
  const {transaction}=require('../../protocols/usb');
  for(const [name,pair] of [['nak',transaction(112,4)],['data0',transaction(109,1,[255])]])
    for(const [role,source] of Object.entries(pair))rows.push(compile(dir,'usb-'+name+'-'+role,source));
  const {txSource,rxSource}=require('../../protocols/ethernet/program');
  rows.push(compile(dir,'ethernet-tx',txSource),compile(dir,'ethernet-rx',rxSource));
  return rows;
}
function mutations(dir){
  const {parse}=require('./reader');
  const plain='step 1 1 1\nhalt\n';
  for(const br of ['\r','\u2028','\u2029']){
    const commented='step 1 1 1; ignored'+br+' msb 1\nhalt\n';
    assert.deepEqual(parse(commented),parse(plain),'comment suffix parsed as code');
    assert.throws(()=>product(commented,Buffer.from('00006804000000c0','hex')),/rotation or age/);
  }
  console.log('PASS non-LF comment boundary regressions');
  const mk=(name,source,index,mask)=>{
    const image=compile(dir,'control-'+name,source);
    const bytes=Buffer.from(image.bytes);
    bytes.writeUInt32LE((bytes.readUInt32LE(4*index)^mask)>>>0,4*index);
    return {name,source,bytes};
  };
  const a='step 4 6 3 msb 1 p2\nstep 2 0 1 msb\nhalt\n';
  const b='wait 1 0 65536\nhalt\n';
  const c='branch 0 0 end\nstep 1 1 1\nend:\nhalt\n';
  const d='.times 8\nstep 3 0 1 lsb 1 p0\n.end\nhalt\n';
  const mutants=[
    mk('pad',a,0,1<<28),mk('enable',a,0,1<<22),mk('sample',a,0,1<<16),
    mk('mode',a,0,1<<20),mk('deadline',b,0,1),mk('wait-pin',b,0,1<<28),
    mk('wait-level',b,0,1<<27),mk('condition',c,0,1<<27),
    mk('rotation',a,0,1<<19),mk('branch-target',c,0,2),mk('repeat-count',d,0,1<<9),
    mk('duration',a,0,1)
  ];
  const semantic=[];
  for(const m of mutants){
    try{product(m.source,m.bytes);semantic.push(m);}
    catch(e){
      // A malformed fixture must not be accepted as a detected semantic bug.
      assert.match(e.message,/rotation or age mismatch|control mismatch/);
    }
  }
  solve(dir,semantic,true);
  console.log('PASS',mutants.length,'binary mutations rejected,',semantic.length,'by SAT counterexamples');
}
function main(args,dir=work('translation'),log=console.log){
  models(dir);
  let images;
  if(args.length===0)images=corpus(dir);
  else if(args.length===2&&args[0]==='--batch'){
    const folder=path.resolve(args[1]);
    images=fs.readdirSync(folder).filter(f=>f.endsWith('.ev')).map(name=>({
      name,source:from(path.join(folder,name)),bytes:fs.readFileSync(path.join(folder,name.slice(0,-3)+'.bin'))}));
  }else{
    assert(args.length<=2&&!args[0].startsWith('-'),'expected source.ev [image.bin] or --batch folder');
    const source=from(args[0]);
    const name=path.relative(root,path.resolve(args[0])).split(path.sep).join('/');
    images=[args[1]?{name:path.basename(args[0]),source,bytes:fs.readFileSync(args[1])}:
      compile(dir,name.startsWith('protocols/i2c/')?name:'user',source)];
  }
  assert(images.length);
  const queries=solve(dir,images);
  let total=0;
  for(const {summary:s} of images){
    log('PASS',s.name,s.expanded,'->',s.words,'words,',s.obligations,'intervals');
    total+=s.obligations;
  }
  log('PASS',images.length,'images,',total,'graph intervals,',queries,'distinct SAT/UNSAT pairs');
  if(!args.length)mutations(dir);
  const loader=require('./load')(dir,images);
  log('PASS public loader',loader);
  const report={images:images.map(i=>i.summary),intervals:total,queries,loader};
  fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(report,null,2)+'\n');
  return report;
}
function certify(args,dir){
  assert(args.length===1||args.length===2,'expected source.ev [image.bin]');
  if(!dir){
    const parent=path.join(root,'out/translation');
    fs.mkdirSync(parent,{recursive:true});
    dir=fs.mkdtempSync(path.join(parent,'run-'));
  }
  const report=main(args,dir,()=>{});
  for(const module of ['core','port']){
    const log=require('node:child_process').execFileSync(process.execPath,
      [path.join(__dirname,module,'prove.js'),...(module==='core'?['--theorem']:[])],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:600000,
        env:{...process.env,EV_PROOF_PARENT:dir}});
    fs.writeFileSync(path.join(dir,module+'.log'),log);
  }
  return {ok:true,dir,...report,coreStateBits:2101,singleLaneLoaderProof:true};
}
if(require.main===module)main(process.argv.slice(2));
module.exports={models,solve,corpus,mutations,main,certify};
