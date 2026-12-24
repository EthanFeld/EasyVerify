'use strict';
// Decode execution windows from pin observations with no simulator state.
// Called after exact RTL/netlist comparison, or on the RTL trace alone.
const path = require('node:path');
const assert = require('node:assert/strict');

function checkSpi(tr, mode, tx) {
  const idle = mode >> 1, phase = mode & 1, h = 6;
  let miso = 0, mosi = 0, edges = 0, previous = idle;
  assert.equal(tr.cycles,19*h+1);
  for (let t = 0; t < tr.cycles; ++t) {
    const v = tr.value[t], clk = v >> 1 & 1;
    const selected = t >= h && t < 18*h;
    assert.equal(tr.oe[t], 7);
    assert.equal(v >> 2 & 1, Number(!selected), 'SPI select');
    if (!selected) assert.equal(clk,idle,'SPI idle level');
    if (clk !== previous) {
      assert.equal(t,(++edges+1)*h,'SCLK edge');
      if (clk === (idle ^ phase ^ 1)) {
        assert.equal(v & 1,tr.value[t-1] & 1,'MOSI setup');
        assert.equal(tr.pads[t] & 8,tr.pads[t-1] & 8,'MISO setup');
        mosi = (mosi << 1) | (v & 1);
        miso = (miso << 1) | (tr.pads[t] >> 3 & 1);
        assert.equal(tr.rx[t+2],miso,'SPI synchronized sample');
      }
    }
    previous = clk;
  }
  assert.deepEqual([edges,mosi,miso],[16,tx,0x96]);
}

function checkTarget(tr, tx) {
  let sent=0, received=0, edges=0;
  for (let t=1; t<tr.cycles; ++t) {
    const v=tr.pads[t], last=tr.pads[t-1];
    if (!(v & 4) && (v & 2) && !(last & 2)) {
      assert.equal(tr.oe[t],1,'MISO must be driven');
      assert.equal(v & 1,last & 1,'MISO setup');
      sent = (sent<<1) | (v & 1);
      received = (received<<1) | (v>>3 & 1);
      edges++;
    }
  }
  assert.deepEqual([edges,sent,received,tr.oe.at(-1)],[8,tx,0x96,0]);
}

// Decode START/repeated START/STOP from SDA while SCL is high. At each
// rising SCL edge record the resolved bit and who pulled SDA low.
function checkI2c(tr, name, tx) {
  const frames = [];
  let bits;
  for (let t=1; t<tr.cycles; ++t) {
    const v=tr.pads[t] & 3, last=tr.pads[t-1] & 3;
    if (last===3 && v===2) {
      bits=[];
      frames.push(bits);
    }
    if (last===2 && v===3) {
      assert.ok(bits,'STOP before START');
      bits=null;
    }
    if ((v & 2) && !(last & 2)) {
      assert.ok(bits,'SCL pulse outside a transfer');
      bits.push([v & 1,tr.oe[t] & 1]);
    }
  }
  assert.equal(bits,null,'missing STOP');
  const encode = (byte,input=false) => Array.from({length:8},(_,i)=>{
    const bit=byte>>(7-i) & 1;
    return [bit,input ? 0 : 1-bit];
  });
  const ack=[0,0], nack=[1,0], restart=[1,0], stop=[0,1];
  const read = [...encode(tx|1),ack,...encode(0x96,true),nack,stop];
  const expected = name.startsWith('combined-')
    ? [[...encode(tx),ack,...encode(0),ack,restart],read]
    : name.startsWith('write-') ? [[...encode(0x80),ack,...encode(tx),ack,stop]] : [read];
  assert.deepEqual(frames,expected,name+' bus transaction');
}

module.exports = function decode(base, lines) {
  const {tap, pixel} = require(path.join(base,'protocols/flex/peers'));
  const {uartReceiver, uartSender} = require(path.join(base,'protocols/serial/peers'));
  let count = 0, clocks = 0;
  let rows = [];
  for (const line of lines) {
    if (line.startsWith('TRACE ')) {
      rows.push(line);
      continue;
    }
    if (!line.startsWith('IMAGE ')) continue;
    const [,name,duration] = /^IMAGE (\S+) PASS run_clocks=(\d+) /.exec(line);
    const cycles = Number(duration);
    // Start with the first execution tick following the acknowledged RUN.
    // The bench follows the final execution tick with a seven-clock ABORT.
    const start = rows.length - 7 - cycles;
    const row = i => rows[i].split(/\s+/);
    assert.ok(start > 0);
    assert.equal(row(start-1)[7], '94', 'RUN acknowledgement');
    assert.equal(row(start+cycles-1)[7], '50', 'HALT');
    const tx = parseInt(row(start-1)[3],16);
    const value = new Uint8Array(cycles), oe = new Uint8Array(cycles);
    const rx = new Uint8Array(cycles), pads = new Uint8Array(cycles);
    for (let t=0;t<cycles;t++) {
      const fields = row(start+t);
      pads[t] = parseInt(fields[4],16) & 15;
      value[t] = parseInt(fields[5],16);
      oe[t] = parseInt(fields[6],16);
      rx[t] = parseInt(fields[8],16);
      const flags = parseInt(fields[7],16);
      assert.equal(flags & 0xf8,t===cycles-1 ? 0x50 : 0x90, 'running status');
    }
    const tr = {value,oe,rx,pads,cycles,fault:false};
    rows = [];
    count++;
    clocks += cycles;
    const rate = Number(name.split('-').at(-1));
    function check() {
      if (name.startsWith('spi-mode')) checkSpi(tr, Number(name.at(-1)),tx);
      else if (name.startsWith('uart-tx-')) uartReceiver(()=>tr,rate,tx);
      else if (name.startsWith('uart-rx-')) {
        uartSender(()=>tr,rate,0x96,{start:29});
        const ticks = Math.round(60e6/rate);
        for (let k=0;k<8;k++) {
          const t=29+(k+1)*ticks+Math.floor(ticks/2);
          assert.equal(pads[t] >> 1 & 1,0x96 >> k & 1,'UART data bit');
        }
      } else if (name==='ws2812') pixel(tr,tx,38,201);
      else if (name==='jtag') {
        const peer = tap(tr,tx,0x4b,2,0,1);
        assert.deepEqual(rx,peer.rx,'TAP receive history');
        for (let t=0;t<cycles-2;t++)
          assert.equal(pads[t] & 8,peer.pins[t+2] & 8,'TDO at tick '+t);
      } else if (name==='spi-target-mode0') checkTarget(tr,tx);
      else if (/^(combined|read|write)-(100|400)$/.test(name)) checkI2c(tr,name,tx);
      else assert.fail('missing pin decoder for '+name);
    }
    check();
    // Negative controls change one recorded bit only after the clean check.
    // Corruptions are local to these decoded arrays, never simulation inputs.
    if (name.startsWith('spi-mode')) value[12 + 6*(Number(name.at(-1)) & 1)] ^= 1;
    else if (name.startsWith('uart-tx-')) value[1] ^= 1;
    else if (name.startsWith('uart-rx-')) pads[29 + Math.floor(1.5*Math.round(60e6/rate))] ^= 2;
    else if (name==='jtag') pads[21*12+1] ^= 8;
    else if (name==='ws2812') value[18433] ^= 1;
    else if (name==='spi-target-mode0') pads[35] ^= 1;
    else {
      const firstRise = pads.findIndex((p,t)=>t>0 && (p&2) && !(pads[t-1]&2));
      assert.ok(firstRise>0);
      pads[firstRise] ^= 1;
    }
    assert.throws(check, {code:'ERR_ASSERTION'},'missed pin corruption in '+name);
  }
  assert.equal(rows.length,0);
  assert.equal(count,17);
  console.log('Decoded '+count+' pin traces over '+clocks+' execution clocks. All '+count+' corruptions rejected.');
};
