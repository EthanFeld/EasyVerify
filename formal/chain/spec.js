'use strict';
const assert=require('node:assert/strict');
const defaults=require('./spi-target.json');

// One dedicated SPI target profile. Timing bounds are constraints on the
// peer. WAIT deadlines are the device's independently checked obligations.
function contract(input=defaults){
  assert.deepEqual(Object.keys(input).sort(),Object.keys(defaults).sort(),'unexpected or missing SPI contract field');
  const c=Object.fromEntries(Object.keys(defaults).map(k=>[k,input[k]]));
  require('./spi').validate(c);
  // Keep the concrete pin experiment small enough to record every cycle.
  assert(c.clockHz<=60000000,'clock exceeds the 60 MHz target');
  assert(c.idleMin>=8&&c.idleMin<=128,'expected 8..128 clocks minimum idle');
  assert(c.halfMin>=8&&c.halfMax<=256,'expected 8..256 clocks per half period');
  assert(c.tailMin>=6&&c.tailMax<=256,'expected 6..256 clocks before deselection');
  assert(c.stallLimit>=Math.max(c.halfMax,c.tailMax)&&c.stallLimit<=4096,'unsupported stall deadline');
  return c;
}

function generate(c){
  const {miso,sclk,cs,mosi}=c.pins;
  const wait=(pin,level,limit=c.stallLimit)=>['wait',pin,level,limit].join(' ');
  const drive='step 1 0 '+(1<<miso)+' msb';
  return [wait(cs,1,65536),wait(cs,0,65536),wait(sclk,0,1),
    '.times '+c.bits,
    '  '+wait(cs,0,1),
    '  '+drive,
    '  '+wait(sclk,1),
    '  '+drive+' 1 p'+mosi,
    '  '+wait(cs,0,1),
    '  '+wait(sclk,0),
    '.end','step 1 0 0',wait(cs,1),'halt',''].join('\n');
}
module.exports={contract,generate};
