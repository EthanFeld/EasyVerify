# EasyVerify

**Two reprogrammable protocol engines with cycle-exact firmware verification.**  
Ethan Feldman · Jane Street Protocol Emulator ASIC Competition · IHP SG13CMOS5L · Tiny Tapeout 8×4

[![Tiny Tapeout GDS, precheck and gate-level test](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml)
[![RTL tests](https://github.com/EthanFeld/EasyVerify/actions/workflows/test.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/test.yaml)
[![Firmware and hardware regressions](https://github.com/EthanFeld/EasyVerify/actions/workflows/verification.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/verification.yaml)

**One launch updates 16 RGBW pixels while exchanging 64 bytes in each direction over UART.** The light strip needs a precise stream of 512 bits. The serial peer decides when each frame starts. A single clock drives two independent programs, so even a bad UART stop bit leaves every LED pulse on schedule.

[Datasheet](docs/info.md) · [Architecture and ISA](DESIGN.md) · [Verification](docs/verification.md) · [Competition checklist](docs/competition.md) · [Apache 2.0](LICENSE)

## Try it

Run `node protocols/burst/test.js` with Node.js 22 and Icarus Verilog. The [pin-level demo](protocols/burst/README.md) uses seven words of firmware for the LEDs and eleven for the 1 Mbaud UART. After loading data through the host port, the two programs finish in **38,741 clocks** (646 µs at 60 MHz). In a second run the UART stops on a deliberately damaged frame. The host can still read the preceding 13 bytes and every pixel finishes on time.

| Capability | Earlier two-lane design | With autonomous bursts |
|---|---|---|
| Data per launch | One shared TX byte | Up to 64 independent TX bytes per lane |
| Receive history | Last byte on each lane | Up to 64 indexed bytes per lane, retained through a peer fault |
| Between transactions | Host issues another RUN | Each engine advances at its own HALT with no extra clock |
| Program space | 64 words per lane | Same 64 words per lane, with separate data storage |

The same chip can instead read an I²C sensor while receiving UART, or use all four pins for a single SPI target. Only the firmware and host data change.

Download [the self-contained workbench](demo/EasyVerify.html) and open it locally. The default Reed program recreates a 151-instruction trace with nine words. Select a bar to inspect the machine code. Switch to SPI, UART, JTAG or addressable RGB, edit the program, and move the cursor over the waveform. The workbench models one engine. The dual-engine demonstration runs on actual RTL through the external loader interface.

With Node.js 22, Icarus Verilog and VVP on PATH, run the following from the repository root. No npm packages are needed.

```sh
node test/release.js
node protocols/duplex/test.js
node protocols/target/test.js
node ev.js compact protocols/flex/jtag.ev out/jtag
node ev.js quick protocols/flex/jtag.ev out/jtag.hex
node protocols/pack.js --check
```

The first command checks the [burst buffers](rtl/tb_burst.v) and [simultaneous I²C and UART](rtl/tb_mixed.v). The second exchanges asynchronous bytes in both directions. The third connects two copies of EasyVerify with different local clocks and checks both sides of an SPI transaction.

## Five protocol families, one instruction set

| Program | Demonstration at a nominal 60 MHz | Words | Evidence |
|---|---|---:|---|
| UART 8N1 | Independent TX and RX with one launch, 115,200 baud nominal (115,163 achieved) | 9 + 10 | [Full-duplex wrapper test](protocols/duplex/README.md) |
| SPI | Controller, modes 0–3, simultaneous transmit and receive at 5 MHz | 7 | [Peer tests](protocols/serial/README.md) |
| SPI | Target, mode 0, dedicated link with a generated 1 or 2 MHz controller image | 18 | [Two-chip link](protocols/target/README.md) |
| I2C | Controller, nominal 100 and 400 kHz, write, read and repeated START register read | 46 / 38 / 64 | [ACK, NACK, stretching and deadline checks](protocols/i2c/README.md) |
| JTAG | One TAP, six-bit USER instruction, eight-bit data scan at 5 MHz | 30 | [TAP model](protocols/flex/README.md) |
| WS2812B-V5/W | One GRB pixel, runtime green with firmware-selected red and blue | 28 | [Pulse-width model](protocols/flex/README.md) |
| SK6812RGBW + UART | 16 RGBW pixels at 800 kbit/s and 64 full-duplex 8N1 exchanges at 1 Mbaud | 7 + 11 | [Simultaneous streams](protocols/burst/README.md) |

All [17 loadable examples](protocols/images/manifest.json) are provided as little-endian binaries with hex and annotated listings. Run `node protocols/pack.js` to regenerate them, including the I2C examples whose ACK branches are linked after section compaction. The [host library](host/README.md) includes image validation and a paired UART example.

## How it works

Each lane has 64 writable words, an eight-bit rotating TX register, an eight-bit receive register and two 64-byte data stores. A STEP drives a value and enable mask for 1–512 clocks. It can sample once, rotate TX and close a hardware loop. WAIT, BRANCH and HALT supply the rest of the control flow. In single mode A owns all four pins. In paired mode A and B each own two. They start together, with either the ordinary shared launch byte or separate staged payloads. Each can wait, advance or time out while the other continues.

The host compiler moves rotations and finds repeated waveforms even when source instruction boundaries differ. A symbolic checker tracks original TX bits, output enables, ordered samples, deadlines and control flow. It can reject an incorrect rewrite without enumerating all input traces. The checker runs on the host, and the hardware executes only the selected image.

- On 244 additional generated programs, Compact fit all 244 into 64 words. The previous search fit 184. Three missed tighter optimization targets.
- A prepared reference reduced median host comparison time from 82.17 to 2.24 microseconds in the recorded benchmark. The numeric checker agreed with the detailed one on 16,863 comparisons.
- Four coding agents attempted 24 paired optimization tasks. Automatic compaction saved a median 2.058 seconds per pair. Feedback alone had a smaller effect and no feedback-enabled first attempt needed correction. See the [experiment report and raw data](trial/REPORT.md).

## Implementation status

The [pre-burst layout](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989237) at `8be93a1` used 40.70% of the core at the 60 MHz target. Adding 2,048 data bits and independent sequencing increased local mapped area from 0.333 to 0.510 mm². The new design maps to 18,441 IHP standard cells. All four [mapped pin tests](results/cmos5l.json) passed, including full buffers, unequal lane speeds, refill, reuse, abort and isolated timeout.

The [routed verification report](https://github.com/EthanFeld/EasyVerify/tree/layout-audit) identifies each tested revision and its timing, utilization and electrical warnings. Check the [official build](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml) for the exact revision you use. Mapped cell area excludes placement and routing. Simulation does not establish measured silicon performance.

The host stages a bounded batch before launch. It cannot refill a running lane. Paired batches have equal row counts but independent schedules. I2C uses external pull-ups, and UART RX requires host bit reversal. See the [pin-level host protocol](rtl/README.md) and [verification limits and AI use](docs/verification.md).

## Source map

- [Tapeout sources](src) and [metadata](info.yaml) follow the [Tiny Tapeout IHP Verilog template](https://github.com/TinyTapeout/ttihp-verilog-template). The black-box tests in [rtl](rtl) share byte-identical source mirrors, checked by the release test.
- [Formal checks](formal/README.md) cover the engine transition rules. [Local mapped-cell results](results/cmos5l.json) record exact library input hashes.
- [Assembler and compiler](ev.js), [protocol generators](protocols), [original examples](examples), [demo](demo) and [earlier single-engine work](HISTORY.md) are included.
