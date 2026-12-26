'use strict';
// Reads machine words, never compiler paths or its asserted period. This is a
// checker for one fixed topology: independent copies, one program per height.
const {validate,trace,link,budget}=require('../proof');
function check(ok,error) { if (!ok) throw Error(error); }

function summarize(words,role) {
  validate(words,role);
  const leaf=role==='leaf', root=role==='root', shard=role==='coordinator';
  const cases=shard ? 16 : leaf || root ? 4 : 8;
  const table=[];
  let timing;
  for (let i=0;i<cases;i++) {
    // Index by [child mask, permission]. Root has no input permission.
    // trace expects [P3 P1 P2 P0]. At leaves these are just TX0 and P0.
    const votes=root ? i : i>>1, permission=root ? 1 : i&1;
    const pins=leaf ? i : (votes&4)<<1 | (votes&1)<<2 | votes&2 | (root ? 0 : permission);
    const t=trace(words,role,pins);
    if (!i) timing=t.timing;
    else check(JSON.stringify(timing)===JSON.stringify(t.timing),'input-dependent timing');
    // The reference policy is a list of ready replica indices, independent of
    // the branching network. Both binary children must be ready to recommend.
    const ready=[0,1,2].filter(k=>votes>>k&1);
    const quorum=Number(ready.length>=2);
    const pair=quorum ? (1<<ready[0]) | (1<<ready[1]) : 0;
    const expected=shard ? pair*permission : root ? 3*quorum : 3*permission;
    if (!leaf && !root) check(t.upValue===quorum,'wrong quorum vote for mask '+votes);
    if (!leaf) check(t.downValue===2*expected,'wrong grant for mask '+votes+' permission '+permission);
    // trace also checks the leaf's actual TX drive, single RX sample and release.
    table.push({up:root ? null : t.upValue, down:leaf ? permission : t.downValue>>1});
  }
  if (shard) {
    const winners=table.map(t=>t.down).filter(Boolean);
    for (const a of winners) for (const b of winners)
      check(a&b,'disjoint authorized pairs');
  }
  return {...timing,cases,table};
}

function prove({depth,images},assumptions={},options={}) {
  check(Number.isInteger(depth) && depth>=1 && depth<=40 && Array.isArray(images) &&
    images.length===depth+2,'expected one image per height, depth 1..40');
  const model=budget({margin:1,...assumptions});
  const {flat=false,deadline}=options;
  check(typeof flat==='boolean' && Object.keys(options).every(k=>['flat','deadline'].includes(k)),
    'invalid proof options');
  check(!flat || depth<=16,'flat check limited to depth 16');
  const shards=2**depth, replicas=3*shards, nodes=5*shards-1;
  const levels=[];
  let localCases=0, rolesChecked=0, linksChecked=0, sampleSlack=Infinity, releasedTicks=Infinity;
  for (let h=0;h<=depth+1;h++) {
    const role=h===0 ? 'leaf' : h===1 ? 'coordinator' : h===depth+1 ? 'root' : 'relay';
    const copies=h ? 2**(depth+1-h) : replicas;
    const children=h===0 ? 0 : h===1 ? 3 : 2;
    // Each coordinator covers three distinct voters. Inductively, each
    // parent covers two disjoint child intervals, each with half its shards.
    if (h) check(children*copies===levels[h-1].copies,'tree coverage');
    try {
      for (let n=0;n<(flat ? copies : 1);n++) {
        const summary=summarize(images[h],role), links=[];
        rolesChecked++;
        localCases+=summary.cases;
        for (let i=0;i<children;i++) {
          const l=link(levels[h-1],summary,i,model);
          sampleSlack=Math.min(sampleSlack,l.upSlack,l.downSlack);
          releasedTicks=Math.min(releasedTicks,l.upGap,l.wrapGap);
          links.push(l);
          linksChecked++;
        }
        if (!n) levels.push({height:h,role,copies,words:images[h].length,...summary,links});
      }
    } catch(e) { throw Error(role+' height '+h+' - '+e.message); }
  }
  const period=levels[0].period, rows=64, clusterTicksUpperBound=period*rows+2*(depth+1)*model.skew;
  if (deadline!==undefined) check(Number.isSafeInteger(deadline) && clusterTicksUpperBound<=deadline,
    'cannot certify deadline');
  return {depth,shards,replicas,nodes,rows,voteBits:replicas*rows,grantsPerSuccess:2*shards,
    period,clusterTicksUpperBound,model,rolesChecked,localCases,linksChecked,
    flatCases:36*shards-12,flatLinks:nodes-1,sampleSlack,releasedTicks,levels};
}
module.exports={prove};
