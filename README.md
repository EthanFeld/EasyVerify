# EasyVerify

**Two reprogrammable protocol engines with cycle-exact firmware verification.**  
Ethan Feldman · Jane Street Protocol Emulator ASIC Competition · IHP SG13CMOS5L · Tiny Tapeout 8×4

[![Tiny Tapeout GDS, precheck and gate-level test](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml)
[![RTL tests](https://github.com/EthanFeld/EasyVerify/actions/workflows/test.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/test.yaml)
[![Firmware and hardware regressions](https://github.com/EthanFeld/EasyVerify/actions/workflows/verification.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/verification.yaml)

Read an I²C sensor on P0 and P1 while a UART byte arrives on P3. The sensor can hold the clock low without delaying a single UART sample. Then replace both programs with a four-pin SPI target. The only thing the host changes is the firmware.

[Datasheet](docs/info.md) · [Architecture and ISA](DESIGN.md) · [Verification](docs/verification.md) · [Competition checklist](docs/competition.md) · [Apache 2.0](LICENSE)

## Try it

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

The first command runs the [simultaneous I²C and UART test](rtl/tb_mixed.v). The second exchanges asynchronous bytes in both directions. The third connects two copies of EasyVerify with different local clocks and checks both sides of an SPI transaction.

## Five protocol families, one instruction set

| Program | Demonstration at a nominal 60 MHz | Words | Evidence |
|---|---|---:|---|
| UART 8N1 | Independent TX and RX with one launch, 115,200 baud nominal (115,163 achieved) | 9 + 10 | [Full-duplex wrapper test](protocols/duplex/README.md) |
| SPI | Controller, modes 0–3, simultaneous transmit and receive at 5 MHz | 7 | [Peer tests](protocols/serial/README.md) |
| SPI | Target, mode 0, dedicated link with a generated 1 or 2 MHz controller image | 18 | [Two-chip link](protocols/target/README.md) |
| I2C | Controller, nominal 100 and 400 kHz, write, read and repeated START register read | 46 / 38 / 64 | [ACK, NACK, stretching and deadline checks](protocols/i2c/README.md) |
| JTAG | One TAP, six-bit USER instruction, eight-bit data scan at 5 MHz | 30 | [TAP model](protocols/flex/README.md) |
| WS2812B-V5/W | One GRB pixel, runtime green with firmware-selected red and blue | 28 | [Pulse-width model](protocols/flex/README.md) |

All [17 loadable examples](protocols/images/manifest.json) are provided as little-endian binaries with hex and annotated listings. Run `node protocols/pack.js` to regenerate them, including the I2C examples whose ACK branches are linked after section compaction. The [host library](host/README.md) includes image validation and a paired UART example.

## How it works

Each lane has 64 writable words, an eight-bit rotating TX register and an eight-bit receive register. A STEP drives a value and enable mask for 1–512 clocks. It can sample once, rotate TX and close a hardware loop. WAIT, BRANCH and HALT supply the rest of the control flow. In single mode A owns all four pins. In paired mode A and B each own two, start together with the same TX byte and run independently. Each can wait, halt or time out while the other continues.

The host compiler moves rotations and finds repeated waveforms even when source instruction boundaries differ. A symbolic checker tracks original TX bits, output enables, ordered samples, deadlines and control flow. It can reject an incorrect rewrite without enumerating all input traces. The checker runs on the host, and the hardware executes only the selected image.

- On 244 additional generated programs, Compact fit all 244 into 64 words. The previous search fit 184. Three missed tighter optimization targets.
- A prepared reference reduced median host comparison time from 82.17 to 2.24 microseconds in the recorded benchmark. The numeric checker agreed with the detailed one on 16,863 comparisons.
- Four coding agents attempted 24 paired optimization tasks. Automatic compaction saved a median 2.058 seconds per pair. Feedback alone had a smaller effect and no feedback-enabled first attempt needed correction. See the [experiment report and raw data](trial/REPORT.md).

## Implementation status

The [baseline Tiny Tapeout run](https://github.com/EthanFeld/EasyVerify/actions/runs/51646662291) at `2955e4d` passed GDS generation, precheck and routed gate-level simulation at a 60 MHz target. The implementation used 40.04% of the core area. The [physical design notes](docs/competition.md#routed-baseline) explain the remaining load warnings and the limits of those results. Check the [official build](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml) for the revision you use.

Separately, the local synthesis mapped the design to 13,163 IHP standard cells totaling 0.333 mm² before placement and routing. All three pin-level tests passed on that functional netlist, including 66,644 clocks of simultaneous I2C and UART traffic. No measured silicon performance is claimed.

The design handles bounded transactions. The engines have no autonomous stream FIFO and share the launch byte. The bus demos are deliberate subsets. I2C uses external pull-ups, and UART RX requires host bit reversal. See the [pin-level host protocol](rtl/README.md) and [verification limits and AI use](docs/verification.md).

## Source map

- [Tapeout sources](src) and [metadata](info.yaml) follow the [Tiny Tapeout IHP Verilog template](https://github.com/TinyTapeout/ttihp-verilog-template). The black-box tests in [rtl](rtl) share byte-identical source mirrors, checked by the release test.
- [Formal checks](formal/README.md) cover the engine transition rules. [Local mapped-cell results](results/cmos5l.json) record exact library input hashes.
- [Assembler and compiler](ev.js), [protocol generators](protocols), [original examples](examples), [demo](demo) and [earlier single-engine work](HISTORY.md) are included.
