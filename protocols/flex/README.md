# Switching between JTAG and addressable RGB

These programs use the same four protocol pins, loader and 64-word core. Load
one image at a time. The rates below assume a 60 MHz core clock. All durations
include the final HALT tick and exclude host loading and launch.

| Program | P0 | P1 | P2 | P3 | Expanded → compact | Core ticks |
|---|---|---|---|---|---:|---:|
| [jtag.ev](jtag.ev) | TDI out | TCK out | TMS out | TDO in | 64 → 30 | 379 |
| [ws2812.ev](ws2812.ev) | DIN out | released | released | released | 129 → 28 | 38,665 |

From the project root, use Node 22. The RTL test needs Icarus Verilog and
VVP on PATH. Add `--save` to the RTL test to refresh [results.json](results.json).

```sh
node ev.js compact protocols/flex/jtag.ev out/jtag
node ev.js compact protocols/flex/ws2812.ev out/ws2812
node protocols/flex/test.js
node protocols/flex/test.js --rtl
```

Use [the loader](../../rtl/README.md) to push the generated little-endian
binary. To create variants, [build.js](build.js) exports source generators.
Running it directly regenerates both checked-in examples.

```js
const { compact, emit } = require('./ev');
const { jtag, decodeTdo, ws2812 } = require('./protocols/flex/build');
emit('out/user2', compact(jtag(2)).words);
emit('out/pixel', compact(ws2812(0x80, 0x10)).words); // red, blue
console.log(decodeTdo(0x96)); // raw RX 0x96 represents target byte 0x69
```

## JTAG USER register

This example expects a single TAP with a six-bit instruction register and
an eight-bit user-designed data register. The builder accepts USER1 through
USER4, with opcodes 0x02, 0x03, 0x22 and 0x23 respectively. The target must
implement the selected register. Its Capture-DR loads a response and its
Update-DR accepts the new command. Other devices and chain lengths can require
different instructions and shift counts.

1. Hold TMS high for five rising TCK edges to reset from any TAP state. Enter Idle.
2. Select the IR path, capture, shift six instruction bits LSB first and update. Return to Idle.
3. Select the DR path, capture, shift eight TX bits LSB first and update. Return to Idle and park TCK low.

The final bit of each shift has TMS high. The program samples P3 on the core
edge that drives each rising TCK during Shift-DR. The first bit ends up in
RX[7], so use `decodeTdo` to recover the peer byte. IR readback is ignored.

TCK runs at 5 MHz with six core ticks per half-period. At a falling edge
numbered 0, the target launches TDO. If the first synchronizer stage can
capture it at edge k, the second captures at k+1 and the core can use it at
k+2. Sampling at edge 6 permits k ≤ 4 in this digital model. The boundary
case has no extra tick of margin. Actual timing depends on clock tolerance,
pad delays, board delays, target timing and setup requirements.

The TAP path and edge rules follow [AMD XAPP503, pp. 2–4](https://docs.amd.com/api/khub/documents/xlTZmuER7kxDesvLn0MJrw/content).
See the [AMD TAP instruction table](https://docs.amd.com/r/en-US/ug585-zynq-7000-SoC-TRM/AMD-TAP-Controller)
and [BSCANE2 user interface](https://docs.amd.com/r/en-US/ug953-vivado-7series-libraries/BSCANE2)
for device-specific context.

## WS2812B-V5/W pixel

Send one 24-bit GRB pixel, MSB first, at 800 kbit/s. TX supplies green at
launch. Red and blue are compiled into the image and default to 0x26 and
0xC9. Change either by rebuilding. The green loop drives high for 18 ticks,
holds the current TX bit for 20 ticks and drives low for 37 ticks. The same
three words encode either pulse length without a data-dependent branch.

| Symbol | High ticks | Low ticks | High ns | Low ns |
|---|---:|---:|---:|---:|
| 0 | 18 | 57 | 300 | 950 |
| 1 | 38 | 37 | 633.3 | 616.7 |

Each reset holds DIN low for 18,432 ticks (307.2 µs), one before and one
after the data. HALT retains low. The last bit's low interval runs directly
into the latch interval. The [Worldsemi V5/W datasheet, pp. 3–4](https://www.world-semi.com/web/userfiles/productfile/WS2812B_V5WDatasheet_V6.1_EN.pdf)
specifies 220–380 ns for a short high, 580–1,000 ns for a long high and
both low intervals, and over 280 µs for reset. Check the actual LED revision
and logic levels before wiring. This example sends one pixel per run.

## Evidence and limits

[peers.js](peers.js) imports no compiler, ISA or simulator code. The JTAG
peer follows all 16 TAP states, checks setup and hold in discrete ticks,
decodes IR and DR, and supplies synchronized TDO from a separately chosen
byte. Because the driver never branches on TDO, the test can construct that
response from a first pass and check the unchanged drive trace on replay.
The pixel peer measures pulse widths, decodes GRB and checks both reset holds.

Software sweeps every TX byte for each of four USER choices and four red/blue
pairs. Each USER run set spans all 16 initial TAP states and all response
bytes. USER1 through USER4 use k = 1 through 4 respectively. These are
paired sweeps. Six negative controls exercise wrong IR and DR, late TDO,
a malformed high pulse, swapped color channels and a short latch.

The RTL run replays all 1,024 JTAG transactions and 16 pixel frames
(green 0x00, 0x55, 0xAA, 0xFF for each red/blue pair). The shared
[cosimulation harness](../../test/cosim.js) compares outputs, enables, RX
and status every execution tick. It drives already synchronized inputs
into the core. Synchronizer delay is modeled by the peer. These checks
cover digital simulation only. No physical target was tested.
