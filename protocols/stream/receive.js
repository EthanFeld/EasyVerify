'use strict';
// The listener drives data and valid to P0 and P1. A valid bit at the first
// slot locks the phase. Skip 16 unstuffed SYNC/PID cells and sample ten
// clocks inside each subsequent slot. Two consecutive holes mean end.
// P2 is Q0, P3 drives the CRC control wire, with pad readback.
function fold(){
  const a=[
    'wait 1 1 2048','step 500 0 8','step 149 0 8',
    'sample:','branch 1 0 gap',
    'work:','step 1 8 8','branch 0 1 one',
    'branch 2 1 high','branch 1 1 low',
    'one:','branch 2 0 high','branch 1 1 low',
    'high:','step 12 8 8','step 23 0 8','branch 3 0 sample',
    'low:','step 2 8 8','step 32 0 8','branch 3 0 sample',
    'gap:','step 39 0 8','branch 1 1 work'
  ];
  // Drain BOTH widths on the same fixed schedule. The judge takes only
  // the active width. Even a failed comparison leaves no slice stranded.
  for(let i=0;i<16;i++)a.push('step 6 8 8','step 34 0 8');
  return [...a,'step 28 8 8','step 1 0 0','halt'].join('\n')+'\n';
}

// P0 on launch selects the format from the low TX bit. A separate
// 32-clock pulse means the complete residue has matched. P1 is VALID,
// P2 is Q0, P3 is command. An incorrect bit causes an immediate WAIT fault.
function judge(){
  const a=['step 4 0 1 lsb 1','branch 0 1 token'];
  for(const width of [16,5]){
    if(width===5)a.push('token:');
    const name='cell'+width,residue=width===5?0x06:0xb001;
    a.push('step 1 0 1','wait 1 1 2048',name+':','step 39 0 1','branch 1 1 '+name,
      'step 39 0 1','branch 1 1 '+name,'wait 3 1 128');
    for(let j=0;j<width;j++){
      a.push('wait 2 '+((residue>>>j)&1)+' 1');
      if(j+1<width)a.push('step 39 0 1');
    }
    a.push('step 32 1 1','step 1 0 0','halt');
  }
  return a.join('\n')+'\n';
}

module.exports={fold,judge};
