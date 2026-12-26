'use strict';
// Decode words and check contracts independently of the compiler. A read on
// P3 is an external input at an internal node, never an internal tree wire.
const {validate,trace,link,budget}=require('../proof');
function check(ok,msg) {if (!ok) throw Error(msg);}
function specification(op) {
  if (op==='grant') return {grant:true};
  // Index the table by 2*left + right. Verify the laws used to compose
  // an exclusive scan instead of assuming an arbitrary gate is suitable.
  const tables=new Map([['prefix',6],['prefix-or',14],['prefix-and',8],['prefix-xnor',9]]);
  check(tables.has(op),'unknown route operation');
  const table=tables.get(op), fold=(x,y)=>table>>(2*x+y)&1;
  const bits=[0,1];
  const identity=bits.find(e=>bits.every(x=>fold(e,x)===x && fold(x,e)===x));
  check(identity!==undefined,'no identity');
  for(const x of bits) for(const y of bits) for(const z of bits)
    check(fold(x,fold(y,z))===fold(fold(x,y),z),'non-associative summary');
  return {grant:false,identity,fold};
}

function summarize(words,role,spec) {
  validate(words,role);
  const leaf=role==='leaf',root=role==='root', priority=spec.grant && !leaf;
  const cases=leaf ? 4 : (root ? 4 : 8)*(priority ? 2 : 1);
  let timing;
  for (let i=0;i<cases;i++) {
    const bits=root ? i*2 : i;
    // Bits in order P3, P1, P2, P0. At a leaf use TX0 and P0 only.
    const result=trace(words,role,bits,priority);
    if (!leaf) {
      const incoming=bits&1, children=[bits>>2&1,bits>>1&1], phase=bits>>3;
      let summary, outputs;
      if (spec.grant) {
        const first=children[phase] ? phase : 1-phase;
        summary=Number(children.includes(1));
        outputs=summary && (root || incoming) ? 2<<first : 0;
      } else {
        const prefix=root ? spec.identity : incoming;
        summary=spec.fold(...children);
        outputs=2*prefix+4*spec.fold(prefix,children[0]);
      }
      if (!root) check(result.upValue===summary,'wrong summary for case '+bits);
      check(result.downValue===outputs,'wrong child outputs for case '+bits+
        ', expected '+outputs+', got '+result.downValue);
    }
    if (!i) timing=result.timing;
    else check(JSON.stringify(timing)===JSON.stringify(result.timing),'input-dependent timing');
  }
  return {...timing,cases};
}

// A common priority source updates once per row, relative to the root.
// Worst-case skew from the root to level h is (depth-h)*adjacentSkew.
// A negative offset means pre-position the bus before the first row.
function phaseWindow(levels,m,requested) {
  const depth=levels.length-1, period=levels[0].period;
  let earliest=-Infinity, latest=Infinity;
  for (const {height:h,phaseRead:t} of levels.slice(1)) {
    const drift=(depth-h)*m.skew;
    earliest=Math.max(earliest,t+drift-m.minDelay+1+m.margin-period);
    latest=Math.min(latest,t-drift-m.maxDelay-m.margin);
  }
  check(earliest<=latest,'no safe phase update interval');
  const offset=requested===undefined ? Math.max(earliest,Math.min(0,latest)) : requested;
  check(Number.isSafeInteger(offset) && offset>=earliest && offset<=latest,
    'unsafe phase update, permitted offsets '+earliest+'..'+latest);
  return {earliest,latest,offset};
}

function prove({depth,op,images},assumptions={},rows=64,options={}) {
  check(Number.isInteger(depth) && depth>=1 && depth<=32 &&
    Array.isArray(images) && images.length===depth+1,'expected one image per height, depth 1..32');
  check(Number.isInteger(rows) && rows>=1 && rows<=64,'invalid burst length');
  check(Object.keys(options).every(k=>['phaseOffset','deadline'].includes(k)),'unknown proof option');
  const model=budget(assumptions), spec=specification(op), levels=[];
  const leaves=2**depth;
  let localCases=0, linksChecked=0, sampleSlack=Infinity, releasedTicks=Infinity;
  for(let h=0;h<=depth;h++){
    const role=!h?'leaf':h===depth?'root':'relay';
    try {
      const s=summarize(images[h],role,spec);
      const links=[];
      if (h) for (const side of [0,1]) {
        const l=link(levels[h-1],s,side,model);
        sampleSlack=Math.min(sampleSlack,l.upSlack,l.downSlack);
        releasedTicks=Math.min(releasedTicks,l.wrapGap,l.upGap);
        links.push(l);
        linksChecked++;
      }
      levels.push({height:h,role,words:images[h].length,copies:2**(depth-h),...s,links});
      localCases+=s.cases;
    } catch(e) {throw Error('height '+h+' '+role+' - '+e.message);}
  }
  const period=levels[0].period, clusterTicksUpperBound=rows*period+2*depth*model.skew;
  if (options.deadline!==undefined) check(Number.isSafeInteger(options.deadline) &&
    clusterTicksUpperBound<=options.deadline,'cluster deadline cannot be certified');
  if (!spec.grant) check(options.phaseOffset===undefined,'scan has no phase');
  const policy=spec.grant ? {phase:phaseWindow(levels,model,options.phaseOffset),
    cyclicServiceBoundRows:leaves} : {identity:spec.identity};
  return {depth,op,model,rows,leaves,nodes:2*leaves-1,period,clusterTicksUpperBound,
    rolesChecked:levels.length,localCases,linksChecked,sampleSlack,releasedTicks,...policy,levels};
}
module.exports={prove};
