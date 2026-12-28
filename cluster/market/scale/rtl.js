'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {work,root}=require('../../fabric/tools');
const {exec}=require('../rtl');
const {programs,deploy,changed,stress}=require('.');
const {tape}=require('../policy');
function run(dir){
  programs(6,dir);
  exec(dir,process.execPath,[path.join(root,'formal/translation/prove.js'),'--batch',dir]);
  exec(dir,'iverilog',['-g2012','-s','tb','-o','tb.vvp',
    ...['src/ev_core.v','src/tt_um_easyverify.v','cluster/market/scale/tb.sv']
      .map(f=>path.relative(dir,path.join(root,f)).replaceAll('\\','/'))]);
  for(const [name,prices] of [['base',tape],['shock',changed],['stress',stress]]){
    console.log('Replaying',name);
    const sub=path.join(dir,name);
    deploy(sub,6,prices);
    exec(sub,'vvp',['../tb.vvp']);
  }
}
function check(dir,write){
  const {score}=require('./score');
  const result={base:score(path.join(dir,'base'),tape),shock:score(path.join(dir,'shock'),changed),
    stress:score(path.join(dir,'stress'),stress)};
  assert.equal(result.stress.filter(r=>r.price===null).length,14);
  assert.deepEqual(result.base.slice(0,33),result.shock.slice(0,33));
  const file=path.join(__dirname,'results.json');
  if(write)fs.writeFileSync(file,JSON.stringify(result,null,2).replace(/\[\s+-?\d+(?:,\s+-?\d+)*\s+\]/g,x=>x.replace(/\s/g,''))+'\n');
  else assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),result);
  console.log('PASS three 192-wrapper sessions, including the single-tick edit and 14 uncrossed auctions');
  require('./negative').negative(dir);
}
if(require.main===module){
  const args=process.argv.slice(2),at=args.indexOf('--replay');
  const dir=at===-1?work('market64'):path.resolve(args[at+1]);
  if(at===-1)run(dir);
  check(dir,args.includes('--write'));
}
