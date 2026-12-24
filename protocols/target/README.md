# SPI target with an external clock

Two copies of the same RTL can exchange a byte in opposite directions
at once. Load the [controller](../serial/index.js) on one and the
[18-word target](spi-target-mode0.ev) on the other. The target measures
no bit period. It follows the external clock with WAIT instructions.

| Signal | Controller pin | Target pin | Driver |
|---|---|---|---|
| MOSI | P0 | P3 | Controller |
| SCLK | P1 | P1 | Controller |
| Active-low select | P2 | P2 | Controller |
| MISO | P3 | P0 | Target |

Use a dedicated link with a shared ground and pull select high during
reload. In the repository root, run the following with Node.js 22,
Icarus Verilog and VVP. The first command runs the entire demonstration.
The other two export firmware for a 1 MHz example at a 60 MHz controller
clock.

```sh
node protocols/target/test.js
node ev.js compact protocols/target/spi-target-mode0.ev out/target
node -e "const {emit,compact}=require('./ev'); emit('out/controller',compact(require('./protocols/serial').spi({mode:0,halfTicks:30})).words)"
```

Arm the target first with its response byte. Leave select high for at
least eight target clocks, then start the controller with its own byte.
Each side uses the [ordinary single-image loader](../../rtl/README.md).
When both report successful completion, their raw receive bytes should
equal each other's launch bytes. Neither needs bit reversal.

## Why this works

The target checks idle-low SCLK after select, drives its MSB, waits for
SCLK high, samples MOSI on the next instruction and rotates its transmit
byte. It waits for SCLK low before driving the next bit. That leaves the
peer responsible for keeping MOSI stable through the high phase. The
final falling edge triggers release of MISO, then the target checks for
deselection before halting. The compiler reduces 54 expanded words to
18 by folding the middle iterations into a six-instruction repeat.

The [testbench](tb_target.v) connects two complete chips through the
public pins. The local clock periods are 16.666 and 18 ns. It reloads
the controller for 2 MHz and 1 MHz nominal SCLK. At each rate, it tests
all 256 controller bytes against the permutation `(73 * byte + 41) % 256`,
checks the wires and reads both RX ports. It also stalls SCLK and raises
select on a rising edge. Both faults must release MISO. The same firmware
must then exchange all 256 bytes without a reload.

## Boundaries

One mode 0, MSB-first byte per launch. Use the slower controller above
for this test. The general-purpose 5 MHz controller image has shorter
setup intervals. The two initial select waits allow 65,536 target clocks
each. Clock transitions and final deselection each have a 256-clock
deadline. A WAIT observes just one pin. A deselect while SCLK is stalled
may leave MISO driven until the deadline. A shared bus would require
external output gating by select. The simulation checks digital behavior
and leaves board timing and electrical margins unmeasured.
