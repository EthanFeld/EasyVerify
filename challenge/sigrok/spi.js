'use strict';

// Each fixture exercises one distinct libsigrokdecode stack above SPI.
// A frame spans one assertion of chip select. MISO values are the simulated
// peripheral's reply at the same byte offsets as MOSI, including dummy clocks.
function transfer(id,label,expect,mosi,miso) {
  return {id,stack:['spi',id],bus:'spi',label,expect,frames:[mosi],
    ...(miso ? {miso:[miso]} : {})};
}
module.exports=function spi() {
  return [
    // Analog and measurement. Both ADC decoders default to a 1.5 V reference.
    {...transfer('ad5626','DAC code 1250','1\\.250V',[0x04,0xe2]),
      options:{spi:{cpol:1,cpha:1}}},
    transfer('ad79x0','ADC code 1365 at one-third scale','0\\.500000V',[0,0],[0x05,0x55]),
    transfer('ltc242x','Channel 1 conversion at one-third scale','0\\.500000V',
      [0,0,0],[0x65,0x55,0x55]),
    transfer('ade77xx','Phase A watt-hour accumulator','AWATTHR: 0x1234',
      [0x01,0,0],[0,0x12,0x34]),
    transfer('adf435x','PLL register 0 integer divider','INT: 100',[0x00,0x32,0x00,0x00]),
    {...transfer('adxl345','Accelerometer full-resolution 16 g range','\\+/-16 g',[0x31,0x0b]),
      options:{spi:{cpol:1,cpha:1}}},
    transfer('adns5020','Optical mouse reset key','Chip_Reset: 0x5a',[0xba,0x5a]),

    // Indicators and input.
    transfer('rgb_led_spi','RGB color 12 8A D4','#128ad4',[0x12,0x8a,0xd4]),
    transfer('max72xx','Scan all eight display digits','Scan limit: 8',[0x0b,0x07]),
    transfer('nes_gamepad','A and Start pressed together','A \\+ Start',[0],[0x6f]),

    // Memories and device identification.
    transfer('spiflash','Flash read at byte address 012345','Address: 0x012345',
      [0x03,0x01,0x23,0x45,0,0],[0,0,0,0,0xab,0xcd]),
    {...transfer('x2444m','Nonvolatile RAM word 3','READ: 0x3 => 0xcafe',
      [0x9e,0,0],[0,0xca,0xfe]),options:{spi:{cs_polarity:'active-high'}}},
    transfer('sdcard_spi','CMD0 with CRC7 and R1 idle response','Card is in idle state',
      [0x40,0,0,0,0,0x95,0xff,0xff],[0xff,0xff,0xff,0xff,0xff,0xff,0xff,0x01]),
    transfer('avr_isp','Three signature reads identify the MCU','Device: Atmel ATmega328P',
      [0x30,0,0,0, 0x30,0,1,0, 0x30,0,2,0],
      [0,0x30,0,0x1e, 0,0x30,0,0x95, 0,0x30,0,0x0f]),

    // Controllers and transceivers.
    transfer('enc28j60','Four-byte Ethernet controller buffer write','Write Buffer Memory: Length 4',
      [0x7a,0x00,0x01,0x02,0x03]),
    transfer('cc1101','Set radio packet length to 32 bytes','PKTLEN \\(06\\) = 20',[0x06,0x20]),
    transfer('mrf24j40','Set the low byte of the PAN identifier','PANIDL: 0x34',[0x03,0x34]),
    transfer('nrf24l01','Read dynamic RX payload length','Payload width = 23',
      [0x60,0xff],[0x40,0x17]),
    transfer('nrf905','Set four-byte radio TX address','Write TX addr: 12 34 56 78',
      [0x22,0x12,0x34,0x56,0x78]),
    transfer('rfm12','Select 868 MHz band','Frequency: 868MHz',[0x80,0xe7]),
    transfer('st25r39xx_spi','NFC reader short-frame request','Cmd TXREQA',[0xc6]),
    transfer('ssi32','Host acknowledgement 81','> ACK:0x81',[0x81,0,0,0],[0x82,0,0,0])
  ];
};
