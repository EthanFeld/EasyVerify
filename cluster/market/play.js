'use strict';
// Run one selected sequence on the public RTL ports. No solver required.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {work}=require('../fabric/tools');
const {build,report}=require('.');
const {scenario,tape,bots,initialMid}=require('./policy');
const {compile,exec,fixtures}=require('./rtl');
const {score}=require('./score');
const limits=require('./formal/bounds.json');

function choose(args){
  if(!args.length)return tape;
  if(args.length===1&&Object.hasOwn(fixtures,args[0]))return fixtures[args[0]];
  if(args.length===2&&args[0]==='--tape')return JSON.parse(fs.readFileSync(args[1],'utf8'));
  if(args.length===2&&['minPnl','maxPnl','minCash','minFills','maxFills'].includes(args[1])){
    const bot=limits.bots.find(b=>b.name===args[0]);
    if(bot)return bot[args[1]].tape;
  }
  throw Error('Use a fixture name, a bot and bound, or --tape file.json');
}
function session(prices){
  assert(Array.isArray(prices)&&prices.length===64,'expected a JSON array of 64 prices');
  scenario(prices); // validate the tape before compiling or running
  const dir=work('market-session');
  compile(dir,false);
  const images=build(dir,prices);
  exec(dir,'vvp',['tb.vvp','+profile=0','+fault=0']);
  const rounds=score(dir,prices,0,images);
  const names=i=>i===null?'':bots[i].name;
  const rows=rounds.map(r=>[r.t,r.mid,names(r.bid),names(r.ask),names(r.buyer),names(r.seller),r.price].join(','));
  fs.writeFileSync(path.join(dir,'trades.csv'),['round,reference,best_bidder,best_asker,buyer,seller,price',...rows,''].join('\n'));
  fs.writeFileSync(path.join(dir,'session.json'),JSON.stringify(report(images,rounds),null,2)+'\n');
  console.table(bots.map((b,i)=>{
    let drift=0,edge=0,buy=0,sell=0;
    for(const [t,r] of rounds.entries()){
      drift+=r.before[i]*(r.mid-(rounds[t-1]?.mid??initialMid));
      edge+=(r.after[i]-r.before[i])*(r.mid-(r.price??r.mid));
      buy+=Number(r.buyer===i);
      sell+=Number(r.seller===i);
    }
    const last=rounds.at(-1),pnl=last.pnl[i];
    assert.equal(drift+edge,pnl);
    const bound=limits.bots[i];
    assert(pnl>=bound.minPnl.value&&pnl<=bound.maxPnl.value);
    return {bot:b.name,buy,sell,cash:last.cash[i],units:last.after[i],drift,edge,pnl};
  }));
  console.log(rounds.filter(r=>r.code).length,'trades. Public pin logs, trades.csv and session.json in',dir);
  return rounds;
}
if(require.main===module)session(choose(process.argv.slice(2)));
module.exports={choose,session};
