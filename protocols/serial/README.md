# Serial firmware for EasyVerify

Run these commands at the project root with Node.js 22. No npm packages are needed.

```sh
node ev.js compact protocols/serial/spi-mode3.ev out/mode3
node ev.js compact protocols/serial/uart-rx-9600.ev out/listen
node protocols/serial/test.js
node protocols/serial/test.js --rtl --save
```

The last command needs Icarus Verilog and VVP on PATH and refreshes
[results.json](results.json). Running `node protocols/serial` regenerates the
eight example sources. Each example is a complete, independent program.
Load the compacted binary as described in the [loader guide](../../rtl/README.md).
Each RUN exchanges a single byte. Wait for done and check fault before trusting RX.

## Change the wire format

```js
const {spi, uartTx, uartRx, decodeRx} = require('./protocols/serial');
const {compact, emit} = require('./ev');
emit('out/peripheral-read', compact(spi({mode: 2, halfTicks: 30})).words);
emit('out/transmit', compact(uartTx({baud: 38400})).words);
emit('out/receive', compact(uartRx({baud: 38400, timeout: 32768})).words);
// Example of host-side decoding after a successful UART RX
console.log(decodeRx(0x69)); // 150, the byte 0x96
```

The builders return assembly text. Mode and timing are chosen when building
the image. TX data comes from the host at launch. At a nominal 60 MHz the
provided examples use the following resources.

| Image | Expanded words | Loaded words | Rate |
|---|---:|---:|---:|
| SPI modes 0, 1, 2 and 3, each | 28 | 7 | 5 MHz |
| UART TX 115200 | 23 | 9 | 115163 baud |
| UART RX 115200 | 24 | 10 | 115163 baud |
| UART TX 9600 | 144 | 23 | 9600 baud |
| UART RX 9600 | 129 | 33 | 9600 baud |

## SPI controller

P0 is MOSI, P1 is SCLK, P2 is active-low chip select and P3 is MISO.
Each transaction simultaneously sends and receives eight bits, MSB first.
The host reads RX directly. For a read-only operation provide a dummy TX byte.

| Mode | Idle clock | Launch MOSI and MISO | Capture |
|---|---|---|---|
| 0 | Low | Select, then falling | Rising |
| 1 | Low | Rising | Falling |
| 2 | High | Select, then rising | Falling |
| 3 | High | Falling | Rising |

For `halfTicks = h` between 3 and 512, the programmed clock is
60 MHz / (2h). Execution starts with h idle clocks. Select stays low
for 17h clocks including h before the first edge and h after the last.
There are h more idle clocks and a one-clock HALT. RUN releases pins
before execution, so provide an external pull-up on chip select.
A peer must tolerate unselected SCLK transitions during startup.

The controller issues a sample instruction two clocks after the SCLK capture
edge. This reads MISO as captured by the wrapper input register on the
engine clock issuing that edge. External SCLK actually changes later due
to clock-to-output and pad delay. The peripheral must already have valid
MISO before this register's setup interval. Budget round-trip delay, skew,
hold time and board loading when choosing h. The shortest programmable
period is a digital test case. No maximum board rate has been measured.

## UART 8N1

TX drives only P0, with one initial high bit, one low start, eight LSB-first
data bits and one high stop. HALT holds mark. Provide idle bias while the
loader releases pins. RX listens on P1 and leaves all pins undriven.
TX and RX use separate programs. For simultaneous execution, see the
[paired UART demonstration](../duplex/README.md). Use logic levels
compatible with the target I/O pads.

Choose integer baud rates from 9600 to 1000000. Each bit takes
`n = round(60000000 / baud)` clocks. Arm RX during idle high, before the
peer sends a frame. A high WAIT arms the receiver and a low WAIT detects
the start. Each WAIT has an independent inclusive timeout of 1 to 65536
clocks (default 65536, about 1.09 ms). The start bit must still be low
at offset floor(n/2). Sample data at that offset plus 1n through 8n,
and require high at the stop center at 9n plus the offset. Start detection
and sampling use the same two-stage input path so the common delay cancels.

A stuck line, late start, false start or low stop causes the same WAIT
fault (status bit 5). Discard RX and rearm on idle. A clean frame requires
`decodeRx(raw)` because the engine shifts the earliest received bit toward
the MSB. RX uses a single center sample, with no majority vote or automatic
resynchronization. There is no FIFO or support for uninterrupted streams.

## What is checked

The suite compares generated and checked-in sources, compiles each image
through both stock equivalence checkers and exercises the packed program
with [independent peers](peers.js). SPI replies follow the edges observed
in a first pass. All 256 TX and RX values occur in each 5 MHz mode, paired
by a permutation. Other half-periods exercise the divider limits and 1 MHz.
UART uses all byte values in each direction at nine rates, fractional peer
timing, selected ±2% peer rate offsets, false starts, low stops, stuck
lines and success on the last permitted WAIT cycle. Single-tick diagnostic
inputs expose sampling skew. These intentionally violate normal setup windows.

The optional RTL run replays all SPI replies and selected UART frames,
faults and timeout boundaries through the existing Icarus comparison bench.
It checks the core cycle by cycle using synchronized inputs. The two-cycle
delay is modeled in the peers. This suite does not simulate pad delays,
metastability or the loader itself.

Timing references are Microchip's [SPI transfer modes](https://onlinedocs.microchip.com/oxy/GUID-A9964E93-D46C-42E6-98D2-4ED783ABB2CE-en-US-2/GUID-0E901CC4-8D8D-458D-8FF5-8898F0C41259.html)
and [asynchronous reception](https://onlinedocs.microchip.com/oxy/GUID-99287649-615D-4D29-913C-BC89F4A22253-en-US-11/GUID-7DC8FA58-AAF6-46E0-ADD0-91B1F955A89D.html).

