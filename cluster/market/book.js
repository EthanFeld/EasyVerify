'use strict';
const {schedule,hold}=require('./schedule');

// A one-bit order wire carries two thresholds, price priority first.
// Slot [T,T+10) means aggressive. [T+10,T+20) means any order.
// The same wire later carries one grant in the opposite direction.
// All times below are relative to the first executed clock of the row.
function merge(height,depth=3) {
  const {period,fill}=schedule(depth);
  if (!Number.isInteger(height) || height<1 || height>depth)
    throw Error('merge outside tree');
  const child=32*height, send=child+32, grant=fill-16*height;
  const code=[
    '; TX bit 0 chooses the preferred child on a tie. Read it back at t=6.',
    'step 6 0 1 lsb 1','branch 0 1 right_first'
  ];
  // P1 is left, P2 is right. Checking the preferred child first within
  // each threshold gives price precedence over the tie breaker.
  for (const [first,second] of [[1,2],[2,1]]) {
    if (first===2) code.push('right_first:');
    code.push('step '+(child+6-7)+' 0 0',
      'branch '+first+' 1 high_first_'+first,
      'branch '+second+' 1 high_second_'+second,
      'step 8 0 0',
      'branch '+first+' 1 low_first_'+first,
      'branch '+second+' 1 low_second_'+second,
      'branch 3 0 empty');
  }
  // A first hit arrives one clock early. The last clock of each
  // announcement is a jump using tied-low P3, retaining the pad latches.
  for (const pin of [1,2]) {
    code.push('high_first_'+pin+':','step 1 0 0',
      'high_second_'+pin+':','step 24 0 0','step 19 1 1',
      'branch 3 0 listen_'+pin,
      'low_first_'+pin+':','step 1 0 0',
      'low_second_'+pin+':','step 14 0 0','step 10 0 1','step 9 1 1',
      'branch 3 0 listen_'+pin);
  }
  for (const pin of [1,2]) {
    code.push('listen_'+pin+':',
      ...hold(grant+7-send-20),'branch 0 0 denied');
    reply(1<<pin);
  }
  // A grant into an empty subtree must never create an order.
  code.push('empty:','step 13 0 0','step 20 0 1',
    ...hold(grant+8-send-20),'denied:');
  reply(0);
  function reply(value) {
    code.push('step 8 0 0','step 16 '+value+' 6',
      'step '+(period-1-grant-32)+' 0 0','halt');
  }
  return code.join('\n')+'\n';
}

// P0 is the bid side and P1 the ask side. The best orders cross iff
// both exist and at least one is aggressive. If both are aggressive
// split the improvement at the midpoint. Otherwise use the passive limit.
function exchange(depth=3) {
  const {price:publishAt,period}=schedule(depth);
  const offset=publishAt-160;
  const code=[
    '; Inspect bid and ask aggression 26 and 25 clocks before clearing.',
    ...hold(134+offset),'branch 0 1 bid_high','branch 1 0 neither',
    '; Aggressive ask. Check for a bid.',
    'step 8 0 0','branch 0 0 no_bid'
  ];
  publish(145,1);
  code.push('bid_high:','branch 1 1 both',
    '; Aggressive bid. Check for an ask.',
    'step 9 0 0','branch 1 0 no_ask');
  publish(146,3);
  code.push('both:');
  publish(136,2);
  code.push('neither:','step 9 0 0','no_bid:','step 1 0 0','no_ask:');
  publish(146,0);
  function publish(t,price) {
    // Both grants start at publishAt. Hold P3:P2 through the final HALT.
    // A chained row releases them on its first clock.
    const value=price<<2;
    code.push('step '+(160-t)+' 0 0','step 16 '+(value|(price?3:0))+' 15',
      // Read our own price pins into RX, high bit first, after the grants.
      'step 1 '+value+' 12 lit 0 p3','step '+(period-publishAt-18)+' '+value+' 12 lit 0 p2','halt');
  }
  return code.join('\n')+'\n';
}

module.exports={merge,exchange};
