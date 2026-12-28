'use strict';

// The first byte of each frame is the complete address + R/W byte.
// A read ends in a controller NACK. Paired frames use a repeated START.
// Check the device's interpreted data rather than the I²C transport.
module.exports=function i2c() {
  function device(id,frames,expect,label) {
    const spec={id,stack:['i2c',id],bus:'i2c',frames,expect,label};
    if (frames.length>1) spec.repeated=true;
    return spec;
  }
  return [
    device('lm75',[[0x91,0x19,0x80]],
      'Temperature: 25[.]5 ','LM75 reads 25.5 degrees Celsius'),
    device('pca9571',[[0x4a,0xa5]],
      'Outputs set: A5','PCA9571 drives output mask A5'),
    device('tca6408a',[[0x42,0x02,0x3c]],
      'Polarity inverted: 3C','TCA6408A inverts input bits 2 to 5'),
    device('mcp230xx',[[0x40,0x0c,0x55,0xaa]],
      'Write GPPUB: AA','MCP23017 auto-increments from pull-ups A to B'),
    device('ltc26x7',[[0xe6,0x31,0xaa,0xaa]],
      '1[.]000000V','LTC2607 sets DAC B to two thirds of the 1.5 V reference'),
    device('mxc6225xu',[[0x2a,0x00],[0x2b,0x15,0x1b]],
      'YOUT: 27','MXC6225XU reads X and Y acceleration counts'),
    device('ds1307',[[0xd0,0,0x45,0x23,0x16,7,0x26,0x12,0x26]],
      '26[.]12[.]2026 16:23:45','DS1307 sets a full BCD date and time'),
    device('rtc8564',[[0xa2,2],[0xa3,0x56,0x34,0x12,0x04,1,1,0x27]],
      '04[.]01[.]27 12:34:56','RTC8564 reads seven calendar registers'),
    device('nunchuk',[[0xa5,0x7b,0x8a,0x80,0x70,0xa0,0xe6]],
      'accelerometer: 513/450/643, Z: pressed, C: not pressed',
      'Nunchuk unpacks three 10-bit axes and both buttons'),
    device('eeprom24xx',[[0xa0,0x28,0x45,0x56,0x32,0x30]],
      'Page write .*addr=28, 4 bytes.*45 56 32 30','24xx EEPROM writes EV20 at offset 28 hex'),
    device('atsha204a',[[0xc8,3,7,0x30,0,0,0,3,0x5d]],
      'Opcode: DevRev','ATSHA204A requests the device revision'),
    device('hdcp',[[0x74,0x41],[0x75,3,0x12]],
      'Bstatus, 3 devices, depth 2, hdmi mode True','Display topology status reports three devices'),
    device('xfp',[[0xa0,0],[0xa1,6]],
      'Module identifier: XFP','Optical module reports the XFP identifier'),
    // A current-address read starting at offset 0. The decoder waits for
    // the full vendor/product block (18 bytes) to publish the product ID.
    device('edid',[[0xa1,0,255,255,255,255,255,255,0,0x10,0xac,0x34,0x12,1,0,0,0,36,35]],
      'Product 0x1234','EDID identifies little-endian display product 1234 hex')
  ];
};
