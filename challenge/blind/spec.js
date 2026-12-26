'use strict';
// Implement solutions.js exporting {solve}. solve(id,x) returns {source,rows?,tx?}.
// source is assembly text, rows a byte array, tx an initial byte. No extra loader
// interactions or clock changes in flight. Up to 512 expanded words, 64 packed.
// All times in ticks starting at the first STEP (tick zero), no leading idle.
// Last stated interval excludes one final HALT tick holding the same drive.
// Omitted pins always high impedance. "Release" means high impedance. All
// other outputs are push-pull except explicit open drains. The host may prepare
// frames, checksums and data-dependent source. x is one byte for TX, null for
// RX (the actual byte comes from the peer). Example peer byte for RX is A6.
// Hex bytes/words in contracts are prefixed 0x. Bit orders apply per field.
//
// Shorthand C(h) = clock on P1, low h then high h, data on P0 stable for both
// halves. CS on P2 where specified. MSB first unless noted. Capture RX bits
// in arrival order (first sample becomes bit 7). No rows for RX. Passive
// peers start 20..300 ticks after launch. For passive captures halt after the
// last required sample but before the trailing guard elapses. Use WAIT to
// watch for edges, timeout <=4096 ticks per edge, fault silently on absent peer.
const tx = [
 ['nec',100000,'NEC envelope. P0 mark high 900 then low 450. 0x00,0xff,x,~x LSB first. Each bit high 56 then low 56 for 0 or 169 for 1. High 56, low 20.'],
 ['sirc',100000,'Sony SIRC-12 envelope. P0 high 240 low 60. Low 7 bits of x then 5-bit address 0x12, both LSB first. Each bit high 60 for 0 or 120 for 1 then low 60.'],
 ['jvc',100000,'JVC infrared envelope. P0 high 840 low 420. Address 0x37 then x LSB first. Each bit high 53 then low 53 for 0 or 158 for 1. High 53 low 20.'],
 ['ev1527',100000,'EV1527 OOK envelope. P0 high 30 low 930. 24 bits 0x4b31 then x. Zero high 30 low 90, one high 90 low 30.'],
 ['ppm',100000,'RC combined PPM. Four channels with start-to-start spacings 100,150,100+(x%101),200. Each P0 pulse high 30. Fifth pulse starts sync interval, end low at tick 2000.'],
 ['oneshot125',8000000,'OneShot125 motor control pulse. P0 high 1000+floor(1000*x/255) then low 2000.'],
 ['sk6812',60000000,'SK6812 RGBW pixel. P0 32 bits 0x0011,x,0x00. Each bit 75 ticks high first 18 for 0 or 36 for 1. End 4800 low.'],
 ['tm1637',1000000,'TM1637 one display data command 0x40|(x&4). Open drain P0 data and P1 clock, 1 = release. Start 11,10 (clock,data). Eight LSB-first C(5) cells, ACK slot C(5) data released. Stop 00,10,11. Each start/stop state lasts 5. Peer supplies ACK, no read required.'],
 ['hc595',20000000,'74HC595 cascade. 16 bits 0x96,x via C(5), P2 latch low. Then all low 5, latch high 5, all low 5.'],
 ['max7219',20000000,'MAX7219 write digit register 3. C(8) bytes 0x03,x. P2 LOAD low during send. Then P0=P1=0, P2 low 8 then high 8.'],
 ['mcp4921',40000000,'MCP4921 DAC. C(10), command 0x3000|(x<<4), CS low, P3 LDAC high. Then P0=P1=0, CS high. LDAC high 20, low 20, high 20.'],
 ['ad9833',20000000,'AD9833 DDS phase zero register write 0xc000|(x<<4). P2 FSYNC low. Data P0, clock P1 HIGH 10 then LOW 10 per bit. End P0 low P1 high P2 high for 10.'],
 ['tlc5940',1000000,'TLC5940 grayscale latch, final 12-bit channel only. C(5) value x<<4, P2 XLAT low P3 BLANK high. P0=P1=0 then XLAT high 5 low 5, BLANK stays high.'],
 ['p9813',12000000,'P9813 color frame only. C(6) four bytes flag, blue x, green 0x5a, red 0xc3. Flag = binary 11 followed by complemented top two bits of B,G,R respectively. End both low 6.'],
 ['dualspi',20000000,'Dual I/O SPI data phase only. x as four consecutive 2-bit pairs, high pair first. P1:P0 data, P2 clock low then high 10 each, P3 chip select low. End P3 high, P2:P0 low 10.'],
 ['pcf8574',1000000,'PCF8574 port write. Open drain P0 data P1 clock. Start, 0x40 and x with released ACK cells after each byte, stop. Start & stop as tm1637, C(5), MSB first. No ACK read required.'],
 ['dac0832',1000000,'DAC0832 write strobe fragment. Low two bits x on P1:P0 (six upper bus bits tied to zero), P2 WR1, P3 XFER with WR2 tied low and CS low, ILE high. P3:P2 sequence 11,10,11,01,11 for 2 ticks each.'],
 ['irda',18432000,'IrDA SIR 8N1 at 115200 baud. P0 positive pulse 30 then low 130 for zero and low 160 for one. Start 0, x LSB first, stop 1.'],
 ['arinc429',1000000,'ARINC 429 bipolar RZ logical TX pair. Data bits low first, 31 bits of 0x60000053|(x<<10), then odd parity. P0 only high for 1, P1 only high for 0, five ticks then both low five. Both low 40 after word.'],
 ['hd44780',1000000,'HD44780 write-only LCD, D5:D4 on P1:P0, D7:D6 tied low, P2 E and P3 RS=1. Write data x & 0x33, high nibble then low, each E low 1 high 1 low 1.'],
 ['uart9',60000000,'MPC multidrop address frame. 1 Mbaud P0 start 0, x LSB first, ninth bit 1, stop 1, each 60.'],
 ['sdi12',120000,'SDI-12 inverted 7E1 character only. P0 start high, low seven bits x LSB first complemented, complemented even parity bit, stop low, each 100.']
];
const rx = [
 ['hc165',20000000,'74HC165 parallel-load. P2 load low for 20, then high for 20, P1 clock low. Eight P1 cycles low 20 high 20, load high. End P1 low P2 high for 20. Read P0 on low phases, peer presents MSB at tick 25, next bits 5 ticks after each rising edge.'],
 ['nes',1000000,'NES controller. P2 latch high 12 then low 6, P1 low. Eight P1 cycles low 6 high 6, latch low. End both low 6. Read raw P0 near end of each low phase. Peer presents MSB tick 12, next bits on rising edges.'],
 ['mcp3008',10000000,'MCP3008 channel 0, high eight result bits. CS low, C(10) send 6 bits 0b110000, null cell then ten result cells, drive P0 low after command. P3 result bits start at tick 142, then every 20, byte MSB first then two zero bits. End P2 high, P1:P0=0 for 10.'],
 ['ds1302',10000000,'DS1302 seconds read. P2 CE high, C(10) 0x81 LSB first. Release P0 for eight further clocks, P1 low 10 high 10 each. Peer changes P0 two ticks after falling edges, first tick 162, sends raw LSB first. End P1=P2=0, P0 released for 10.'],
 ['dht11',1000000,'Passive DHT11 first humidity byte following response preamble. P0 idle high, 8 cells low 50 then high 26 for 0 or 70 for 1, MSB first, falling edge after last bit. Sample 40..50 ticks into each high/short-high-plus-low cell. Halt within 100 ticks of last rising edge.'],
 ['psx',20000000,'Passive PlayStation controller response byte. P1 idle high, falling then rising with half-cycles 30..48 ticks. P0 changes on falling edges, raw LSB first. Sample on rising edges, halt within 24 ticks of last rising.'],
 ['ssi',20000000,'Passive SSI encoder word. P1 idle high, falling then rising with half-cycles 18..31 ticks. First falling latches position. P0 presents MSB on first rising edge, then one bit per rising edge. Sample on next falling edge for each of eight bits. Halt within 15 ticks of last falling.'],
 ['i2cack',20000000,'I2C passive listener with active ACK. P1 clock, P0 data idle high. START P0 falls, 30 later P1 falls. Eight data cells low then high, half periods 20..38. Peer sets P0 on falling edges, MSB first. Sample rising edges. Pull P0 low within 10 ticks of ninth falling edge, through ninth rising edge, release within 10 ticks of tenth falling, halt within 15 ticks. No other drives.']
];
const tasks = [...tx,...rx].map(([id,hz,contract],i)=>({id,hz,contract,receive:i>=tx.length,example:0xa6}));
module.exports={tasks};
