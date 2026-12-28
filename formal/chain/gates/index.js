'use strict';
// Snapshot each input so that the digest describes exactly what the tools read.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {root} = require('../../../cluster/fabric/tools');
const {cache,hashes:expected,revision,sha256} = require('./fetch');

const frozenRoute = 'd4636fefdc2eca9784ebc6446fbbf5dce523c61cdb9404ddc7c0aa05522ece05';
const rtl = ['ev_core.v','tt_um_easyverify.v'];
const lib = 'sg13cmos5l_stdcell_typ_1p20V_25C.lib';
const frozenInputs = {
  'ev_core.v':'89db864f61bfaa98120c347e8f7875050c0b4b4a72443cf71d5509982046a75b',
  'tt_um_easyverify.v':'42e761b355512815a9ea09226ede9987624be7f9787abe8e1668f42970510e1e',
  'config.json':'e331de7a8c09dbe9585bd73a93cb28c83482aca09976c083b465524f7fe5b126'
};

function frozenBytes(){
  const compressed=fs.readFileSync(path.join(__dirname,'tt_um_easyverify.v.gz'));
  const bytes=require('node:zlib').gunzipSync(compressed,{maxOutputLength:6500000});
  if(sha256(bytes)!==frozenRoute)throw Error('Archived routed netlist SHA-256 mismatch');
  return bytes;
}

function yosys(cwd,...args) {
  // ABC cannot parse some Windows sandbox temp paths. Keep its files local.
  const env = {...process.env,TMP:cwd,TEMP:cwd,TMPDIR:cwd};
  if (process.platform==='win32') {
    const key = Object.keys(env).find(k=>k.toLowerCase()==='path');
    const bin = env[key].split(';').find(p=>fs.existsSync(path.join(p,'yosys.exe')));
    if (bin) env[key] = [bin,path.resolve(bin,'../lib'),env[key]].join(';');
  }
  return execFileSync('yosys',args,{cwd,env,windowsHide:true,encoding:'utf8',timeout:300000});
}

function cellDir(cells) {
  const candidates = cells ? [cells] : [
    cache, path.resolve(root,'../pdk'),
    process.env.PDK_ROOT && path.resolve(process.env.PDK_ROOT,'ihp-sg13cmos5l/libs.ref')
  ].filter(Boolean);
  for (const candidate of candidates) {
    const base = path.resolve(candidate);
    for (const dir of [base,path.join(base,'sg13cmos5l_stdcell'),
                       ...(path.basename(base)==='verilog' ? [path.dirname(base)] : [])]) {
      if (fs.existsSync(path.join(dir,'verilog/sg13cmos5l_stdcell.v'))) return dir;
    }
  }
  throw Error('Missing IHP CMOS5L models. Set CELLS to sg13cmos5l_stdcell or run node formal/chain/gates/fetch.js');
}

function prepare(dir,options={}) {
  if(options.routed&&options.netlist)throw Error('Choose --routed or --netlist FILE');
  const supplied = options.routed || options.netlist || (process.env.FINAL && path.join(process.env.FINAL,'nl/tt_um_easyverify.nl.v'));
  if (!supplied && options.netlistSha256) throw Error('A netlist digest requires a supplied netlist');
  const cells = cellDir(options.cells || process.env.CELLS);
  const cwd = path.resolve(dir,'gates');
  fs.mkdirSync(cwd,{recursive:true});
  const hashes = {};
  function snapshot(name,bytes) {
    hashes[name] = sha256(bytes);
    const target = path.join(cwd,name);
    fs.writeFileSync(target,bytes);
    return target;
  }
  const files = [];
  const io = path.resolve(cells,'../sg13cmos5l_io/verilog/sg13cmos5l_io.v');
  if (supplied && fs.existsSync(io)) files.push(snapshot(path.basename(io),fs.readFileSync(io)));
  let pinned = true;
  for (const [name,digest] of Object.entries(expected)) {
    if (supplied && name.startsWith('lib/')) continue;
    const target = snapshot(path.basename(name),fs.readFileSync(path.join(cells,name)));
    if (hashes[path.basename(name)]!==digest) {
      if (cells===cache) throw Error('IHP SHA-256 mismatch for '+name);
      pinned = false;
    }
    if (name.endsWith('.v')) files.push(target);
  }
  const metadata = {};
  const netlist = path.join(cwd,'netlist.v');
  if (supplied) {
    const bytes = options.routed ? frozenBytes() : fs.readFileSync(supplied);
    if (options.netlistSha256 && sha256(bytes)!==options.netlistSha256.toLowerCase())
      throw Error('Supplied netlist SHA-256 mismatch');
    snapshot('netlist.v',bytes);
    metadata.tool = 'external';
    if(hashes['netlist.v']===frozenRoute){
      if(!pinned)throw Error('Routed proof needs the pinned CMOS5L models');
      snapshot(lib,fs.readFileSync(path.join(cells,'lib',lib)));
      for(const [file,expectedHash] of Object.entries(frozenInputs)){
        snapshot(file,fs.readFileSync(path.join(root,'src',file)));
        if(hashes[file]!==expectedHash)throw Error('Frozen route source mismatch '+file);
      }
      metadata.tool='Tiny Tapeout GDS run 51735538056';
    }
  } else {
    // Same target period and cell library as test/map.js.
    for (const name of rtl) snapshot(name,fs.readFileSync(path.join(root,'src',name)));
    snapshot('map.ys',[
      'read_verilog '+rtl.join(' '),
      'synth -flatten -noabc -top tt_um_easyverify',
      'dfflibmap -liberty '+lib,
      'abc -liberty '+lib+' -D 16666',
      'clean',
      'read_liberty -lib -ignore_miss_func '+lib,
      'check -assert',
      'stat -liberty '+lib,
      'write_verilog -noattr -noexpr -nodec -nohex netlist.v',''
    ].join('\n'));
    metadata.tool = yosys(cwd,'-V').trim();
    yosys(cwd,'-Q','-q','-l','map.log','-s','map.ys');
    const log = fs.readFileSync(path.join(cwd,'map.log'),'utf8');
    metadata.areaUm2 = Number(log.match(/Chip area for module [^\n]*?:\s*([\d.]+)/)?.[1]);
    if (!metadata.areaUm2) throw Error('Missing CMOS5L area in map.log');
    hashes['netlist.v'] = sha256(fs.readFileSync(netlist));
  }

  const text = fs.readFileSync(netlist,'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'');
  const cellCount = (text.match(/^\s*sg13cmos5l_\w+\s+\S+\s*\(/gm)||[]).length;
  if (!/\bmodule\s+tt_um_easyverify\b/.test(text) || cellCount<2000 || /\balways(?:_ff|_comb)?\s*[@(]/.test(text))
    throw Error('Expected a structural CMOS5L netlist of tt_um_easyverify');
  files.push(netlist);
  const netlistSha256 = hashes['netlist.v'];
  const kind = !supplied ? 'mapped' : netlistSha256===frozenRoute ? 'routed' : 'external';
  return {
    kind,files,defines:['GL_TEST','FUNCTIONAL','SIM'],cellCount,netlistSha256,hashes,
    standardCellRevision:pinned ? revision : null,...metadata
  };
}

module.exports = {prepare,frozenRoute,frozenBytes,cellDir};
