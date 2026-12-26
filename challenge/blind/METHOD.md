# What the second firmware trial measures

One AI agent wrote [30 wire contracts](spec.js), the [pin judge](oracle.js)
and the [input generator](vectors.js). A different agent received the
contracts and a public example byte. It was asked to develop firmware
without reading the judge or the held-out values. The agents shared a
workspace. Separation relied on instructions, with no filesystem barrier.
The project chose the operations for variety and feasibility. They provide
a reproducible engineering exercise, with no independent certification,
random sample of all protocols or estimate of human development time.

## What was fixed

* The [original draw](../draw.js) checks the source fingerprints of the
  frozen RTL, ASIC configuration and key assembler, optimizer and validator
  components. Each test uses the top-level pins of that chip.
* The firmware author knew one example, 0xA6. Three more byte values per
  task were held back. These include simple extremes on most tasks.
  Some operations use only part of the byte, so distinct vectors need
  not produce distinct wire traces. The inputs include raw stress patterns
  that a real sensor would rarely or never report.
* SHA-256 of the contracts and serialized vectors was recorded within the
  working session before the hand-in. The runner checks these against fixed
  constants. The JSON reports also bind the firmware and judge sources.
  This makes later edits detectable against those records. There was no
  third-party timestamp or public draw for this round.

## What passes

The host may build each outgoing frame, including new firmware for each
payload. For all eight receiver tasks it gets only the task ID and a null
argument. No host command supplies data or selects a path after launch.
The runner checks image size and translation, then [loads the
wrapper](../pads.v) through its ordinary host port. It assigns each test
an input clock from the contract and uses one core. The clock is a fixture
setting. The chip has no internal clock synthesizer.

For the 22 transmit operations the judge checks every tick, including the
four output enables, final duration and HALT hold. It reconstructs the
data or checks the expected intervals directly. The four host-clocked
receivers must also return the correct byte in the public receive register.
The four externally timed operations vary arrival time and, where relevant,
the duration of individual clock phases. The judge checks their return byte,
finish window and silence, with one permitted open-drain ACK pulse for
the I²C listener. The fixture checks observable results. It cannot directly
see which internal tick sampled a pin. A passing trace does not prove all
inputs, skew, sample positions or behavior between clock edges.

On each public example, the runner changes one loaded word. It flips
one duration bit on a transmitter or clears the final encoded sample on
a receiver. A repeated word may affect more than one sample. Both the
translation check and the independent pin judge have to reject the
change. Each of the four externally timed tasks also faces a missing peer.
The chip must enter fault and leave every output disabled.

The normal replay checks the report on RTL. With the same design and
matching IHP library, `node challenge/blind/run.js --routed NETLIST LIBS`
compares a functional gate-level run to that report. Neither mode measures
physical signals, pad delays, receiver thresholds or setup and hold.

## Reading the names

These are 30 **operations**. Several use the same underlying transport.
The [contracts](spec.js) give exact pins, integer clock budgets and byte
orders for this exercise. The following references help interpret their
scope.

| Cases | What the fixture leaves to the system |
|---|---|
| [NEC](https://www.vishay.com/docs/80071/dataform.pdf), SIRC, [JVC](https://arduino-irremote.github.io/Arduino-IRremote/ir__JVC_8hpp_source.html), EV1527, IrDA | Digital envelopes or pulses. No carrier generator, optical or RF electronics, repeat policy or learned pairing. |
| PPM, OneShot125 | One frame or pulse. No actuator or closed-loop control. |
| SK6812, [P9813](https://seeeddoc.github.io/Grove-Chainable_RGB_LED/res/P9813_datasheet.pdf), [TLC5940](https://www.ti.com/lit/ds/symlink/tlc5940.pdf) | One RGBW pixel, a color frame without chain delimiters, or only the last 12 bits of a 192-bit grayscale shift and latch. |
| TM1637, [PCF8574](https://www.nxp.com/docs/en/application-note/AN469.pdf) | A command or port write with scripted acknowledgments. The program releases the data line but need not inspect the ACK. |
| [HC595](https://www.ti.com/lit/ds/symlink/sn74hc595.pdf), [MAX7219](https://www.analog.com/media/en/technical-documentation/data-sheets/max7219-max7221.pdf), [MCP4921](https://ww1.microchip.com/downloads/aemDocuments/documents/OTH/ProductDocuments/DataSheets/22248a.pdf), [AD9833](https://www.analog.com/media/en/technical-documentation/data-sheets/AD9833.pdf) | Specific shift, register or DAC operations. No peripheral startup, analog output or continuous streaming. |
| Dual SPI, DAC0832, HD44780 | Only a data phase, strobe sequence or two nibbles. Parallel examples assume selected data lines tied low. |
| ARINC 429, 9-bit UART, SDI-12 | One logical word or character before any line driver. |
| [HC165](https://www.ti.com/lit/ds/symlink/sn74hc165.pdf), NES, [MCP3008](https://cdn-shop.adafruit.com/datasheets/MCP3008.pdf), [DS1302](https://www.analog.com/media/en/technical-documentation/data-sheets/DS1302.pdf) | Scripted return data. The ADC checks eight upper data bits, the clock chip one register. |
| DHT11, PlayStation, SSI, [I²C ACK](https://www.nxp.com/docs/en/user-guide/UM10204.pdf) | A byte or word segment after any required initialization. The ACK task accepts the supplied byte unconditionally, with no address filter. |
