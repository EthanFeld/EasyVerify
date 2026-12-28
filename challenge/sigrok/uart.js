'use strict';

// Sixteen 11-bit proportional channels packed least significant bit first.
// The last value straddles the last two payload bytes. The serial trace
// represents the logic-level UART after the SBUS input inverter.
function sbus() {
  const channels=Array(15).fill(992).concat(1573);
  let packed=0n;
  for (const value of channels.reverse()) packed=(packed<<11n)|BigInt(value);
  const payload=Array.from({length:22},(_,i)=>Number((packed>>BigInt(i*8))&255n));
  return [0x0f,...payload,1,0];
}

module.exports=function uart() {
  function device(id,bytes,expect,label,format={}) {
    return {id,stack:['uart',id],bus:'uart',frames:[bytes],expect,label,...format};
  }
  return [
    device('pan1321',[0x52,0x4f,0x4b,13,10],
      'Device initialized correctly','PAN1321 reports a successful initialization'),
    device('amulet_ascii',[0xd6,...Buffer.from('2A1234')],
      'Value: 0x1234','Amulet sets word variable 2A to 1234 hex'),
    device('modbus',[1,6,0,0x11,0x12,0x34,0xd4,0xb8],
      'Register Value 0x1234 / 4660','Modbus RTU function 06 echoes a single register write',
      {baud:19200,parity:'even'}),
    device('midi',[0xb2,7,0x55],
      'Channel 3: control change .*channel volume MSB.*param = 0x55',
      'MIDI controller 7 sets channel 3 volume to 85',{baud:31250}),
    device('arm_itm',[0x1b,0xbc,0x9a,0x78,0x56],
      '3: 0x56789abc','ARM ITM sends a 32-bit word on stimulus port 3'),
    device('arm_etmv3',[8,0x20,0x35,0x12,0,8],
      'Tracing enabled, PC 0x08001234, thumb state','ARM ETMv3 I-Sync recovers a Thumb PC'),
    // Byte 15 supplies bit zero of the even-position payload bytes.
    device('arm_tpiu',[3,0x1b,0xde,0xad,0xbe,0xef,5,0,0,0,0,0,0,0,0,2],
      '0xdf','ARM TPIU reconstructs byte DF in trace stream 1'),
    device('sbus_futaba',sbus(),
      '1573','Futaba SBUS channel 16 is 1573',{baud:100000,parity:'even',stop:2}),
    // Protected identifier 0x92 and enhanced checksum over PID, 34 and 56.
    device('lin',[0x55,0x92,0x34,0x56,0xe2],
      'ID: 12 Parity: 2 [(]ok[)]','LIN checks both parity bits of identifier 12 hex',
      {baud:19200,breakBits:14,markBits:2}),
    device('dmx512',[0,0x80,0x23,0xc8],
      'CHANNEL 3: 200','DMX512 slot 3 is 200 after a 100 microsecond break',
      {baud:250000,stop:2,breakBits:25,markBits:3})
  ];
};
