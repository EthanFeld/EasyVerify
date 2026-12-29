# EasyVerify

**Two reprogrammable protocol engines with cycle-exact firmware verification.**  
Ethan Feldman · Jane Street Protocol Emulator ASIC Competition · IHP SG13CMOS5L · Tiny Tapeout 8×4

[![Tiny Tapeout GDS, precheck and gate-level test](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml)
[![RTL tests](https://github.com/EthanFeld/EasyVerify/actions/workflows/test.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/test.yaml)
[![Firmware and hardware regressions](https://github.com/EthanFeld/EasyVerify/actions/workflows/verification.yaml/badge.svg?branch=main)](https://github.com/EthanFeld/EasyVerify/actions/workflows/verification.yaml)

## One tick changes 12 later trades

**[Open the exchange](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/exchange/index.html)** by saving the HTML and opening it offline.
Lower the reference price from 102 to 101 in auction 34. The trade still
prints at 101. Click the new buyer, **Value #33**, to see the 61-word
program that won the order. Jump to the next change. Even with the
original feed restored, 12 later trades change hands and six change price.

[![Two runs of the same 64-bot exchange, with the one-tick edit selected](demo/exchange/preview.svg)](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/exchange/index.html)

One frozen chip can be a trader, router or exchange just by loading
different firmware. The [connected simulation](cluster/market/scale)
uses 192 copies of the submitted RTL. **Stress test** shows why the
exchange sometimes refuses to trade. The [proofs](cluster/market/scale/formal)
check price priority, paired settlement and conditional service at 14
sizes. A separate 65,536-bot **software replay** processes 2,585,836 orders.

## One chip heard its own command

**[Inspect the blind HDQ trial](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/hdq/index.html)** offline.
A separate AI programmer saw the wire specification and instruction set.
Its first read failed all 400 hidden cases. After one public diagnostic
it changed two timing constants. The same 18-word image then passed
every hidden case, including 64 faults followed by recovery.

Another 18-word program passes exactly the same tests and still gets a
read wrong. [See how Z3 found the missing combination](challenge/hdq)
and how the real RTL reproduces it. The repaired program also matches
the routed gates over three transactions.

**What else fits on one chip?** Start with the [12 post-layout challenges](challenge),
[101 decoded transactions](challenge/sigrok) or the [routed SPI proof](formal/chain/gates).
One low-speed USB host exchange takes 194 instructions. EasyVerify packs
it into exactly 64 and checks every drive, sample and wait against the
source. A second copy runs the device in 59 words.

[Read the submission](docs/submission.md) · [Open the experiment guide](demo/proof) · [Reproduce the draw](challenge) · [Architecture](DESIGN.md) · [Datasheet](docs/info.md) · [Verification](docs/verification.md) · [Apache 2.0](LICENSE)

## Break the program and find the failure

**[Run the smaller 240-clock exchange](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/market/index.html)** by saving the HTML and opening it offline.
Eight trading bots place orders, a pair of trees ranks them and a clearing
program returns fills. All 24 chips run the frozen RTL. Replay the market
maker’s worst session, or flip one firmware bit and watch a share appear
without a change in the printed price. The [market experiment](cluster/market)
checks latency and settlement, then finds exact outcomes across all
**2¹⁹²** possible 64-round price paths in the synthetic market.

**[Download the SPI walkthrough](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/chain/index.html)** and open the saved HTML in a browser.
The controller sends `0x96` and receives `0x53`. Clear one bit in the
firmware and the chip reads `0x16` instead. Click any bit to find its
instruction or interrupt the clock to see recovery. The [walkthrough](formal/chain)
includes a [proof of the routed chip](formal/chain/gates). For arbitrary
digital inputs from corresponding states, all 6,269 next-state bits and
24 outputs agree with RTL. Every clock and asynchronous reset pin is checked.
The SPI replay matches all 15,133 clocks, including 25 recoveries without a reload.
Use `node ev.js demo --replay` to recheck the saved experiment with Z3 and
Yosys with ABC. Run `node formal/chain/gates/fetch.js` then
`node ev.js demo --routed --check` to rebuild it from the frozen netlist.

**[Try the I²C timing boundary](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/formal/i2c/index.html).**
Open the saved HTML and compare reads 66 and 67. One extra clock of stretching
causes a timeout even though the simulated wire has already risen. Read 68
recovers without reloading. [Rebuild the proof and replay](formal/i2c).

**[Follow a USB packet from payload to verdict](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/protocols/stream/index.html).**
Save the HTML and open it offline. Choose an eight-byte DATA0 packet or
flip one feedback sample in an IN token. The [connected RTL experiment](protocols/stream)
uses copies of the frozen chip to compute the CRC while transmitting, insert
stuff bits, decode both rails and independently check the received CRC.
The host stays idle from launch through the verdict. Compare the smaller
[two-lane implementation](protocols/autonomous) on one chip.

[![EasyVerify interactive experiment showing a one-bit mistake that passes four examples](demo/proof/preview.png)](demo/proof/index.html)

Download the [standalone experiment](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/proof/index.html) and open the saved file in a browser. Compare the Vela traces on the four visible examples, try the hidden input, then inspect Reed's nine-word loop. No server or installation is required.

**[Watch the three-minute video](https://github.com/EthanFeld/EasyVerify/raw/refs/heads/main/demo/showcase/EasyVerify.mp4)** or use the [offline
player](demo/showcase). Jump to 1:46 for USB line coding or 2:30 for a replay of the
physical UART test on the Tang Nano 20K.

## What can change after layout?

**[101 sigrok decoders, one chip per capture](challenge/sigrok).** A USB
address change, a 1-Wire memory write and a CAN frame all run on the same
unchanged RTL. [Download the offline explorer](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/sigrok/index.html)
to follow a decoded value back to its pin transitions, source and binary.
The 101 examples use 45 underlying logic decoders. Each replays a selected
digital transaction, including the peer's signals where needed.

**[Prove a program from source to core](formal/translation).** Run
`node ev.js prove examples/spi.ev` with Yosys, Z3 and Icarus installed.
An independent reader checks the emitted bytes against source behavior
for every TX byte and synchronized pin history. A separate proof checks
the chip's loader and all 2,101 state bits of one engine. The original
compiler and chip RTL are unchanged.

**[One FPGA image, 30 new wire tasks](challenge/blind).** A second AI
agent programmed the chip from written contracts without seeing the pin
judge. All 30 passed the first evaluation. Over UART we loaded the same
programs into [one Tang Nano instance](fpga/tang20k/blind). All 120
nominal runs matched, and the judge caught every one of 30 deliberately
damaged images. Four missing peers timed out. This is an internal
60 MHz replay of digital pin behavior.

Download the [standalone trace viewer](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/blind/index.html)
and open the saved file. The first example shows a one-clock error
at tick 899. Press the left arrow button to wrap to I2CACK. Both
programs drive the same pins for 530 clocks, yet the second loses
the incoming byte. [Recording and test method](demo/blind)

**[From a USB token to configuration 1](fpga/tang20k/usb).** On the board,
two copies of the chip did the line coding. The FPGA supplied an endpoint
controller and a scripted host. All 113 observations matched RTL, including
an address retry after a lost ACK. The USB lines stayed inside the FPGA.
The [external pad build](fpga/tang20k/usb/external) is ready for a separate
bench test.

**[Four senders, one wire](demo/grants).** Try input FF in the offline
hardware replay. Three senders see a false permission bit at the ordinary
sample time, yet only the fourth transmits. Six extra firmware words let
each transmitter reject a one-clock error without delaying the UART start.
The [Tang Nano 20K](fpga/tang20k/grant) passed all 256 cases.

| Experiment | Result |
|---|---|
| [Can one vote stop a trillion shards?](cluster/quorum) | A conditional proof covers 5.50 trillion logical nodes with 42 firmware images and 336 local cases. A separate software run checked 3.22 billion replica results. [Try a one-bit firmware error offline](demo/quorum/index.html). |
| [Who wins slot 64?](demo/fairness) | Step through a 64-client arbitration tree, then freeze priority to reproduce starvation. [Standalone viewer](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/fairness/index.html) |
| [Share the link fairly](cluster/route) | A 64-client proof bounds waiting to 64 accepted slots. Weighted reservations let sensors ask for different intervals. A 128-slot RTL test awarded 120 grants. Fixed slots would have served 64 of the same requests. |
| [Send a byte to the FPGA](fpga/tang20k/cluster) | Two EasyVerify programs handle an external UART. Fourteen more instances process eight rotations of each input. The Tang Nano 20K passed all 2,048 decisions, rejected a late group and recovered. |
| [Change USB packets without reloading](protocols/usb/live) | A 62-word program encodes data and inserts stuff bits at runtime. A 58-word listener decodes the wire. Across three feeder rates the RTL passed 2,410 transmissions and rejected nine injected errors. The host supplies CRC. |
| [Recover the clock from 10BASE-T](protocols/ethernet) | Two programs of 18 and 28 words encode and recover Manchester data. In simulation a 1,500-byte payload arrived intact after 733 clocks of accumulated drift. Companion RTL handles framing, FCS and buffering. |
| [Answer a low-speed USB request](protocols/usb) | Two chips exchange IN → DATA0 FF → ACK or IN → NAK. Ten clean exchanges at five clock ratios. All 408 corrupted or misaddressed trials rejected. Fixed packets, no enumeration. |
| [Forward data the host has never seen](protocols/bridge) | Two 1 Mbaud UART streams react to each incoming bit in 33 clocks. Echo, XOR, AND and OR run on the same engines. Four images, 262,144 interpreter cases and 1,024 good RTL frames. |
| [Take a post-layout challenge](challenge) | Twelve selected operations from PS/2 to I²S passed at the pins. Five sources exceeded the store. Every packed image fit in 36 words or fewer. The 10 Mbit/s Manchester example is a frame prefix. |
| [Run both chips on a Tang Nano 20K](fpga/tang20k) | On the board, a damaged request silenced the device and a damaged reply suppressed the host ACK. All 32 serial samples matched simulation across three repeating cases. The USB signals stayed inside the FPGA. |
| [Can every replica start the job?](cluster) | A distributed program combines readiness votes and returns the decision to every leaf. The checker reuses proofs by tree level. A 15-chip RTL test exercises the public ports, and a three-core SAT check finds and repairs a timing failure. |
| [What if groups run at different speeds?](cluster/fabric) | A [112-chip simulation](cluster/fabric/large.md) checked 768 group results and 48 final decisions. A [six-chip proof](cluster/fabric/endtoend) covers every digital clock interleaving, including stalls and tag wrap. External logic checks timing and combines matching batches. |

### Build and debug your own firmware

With Node.js 22, start a [project](sdk) that sends 12 bytes over UART and
checks what happens when the receiver is disconnected. No packages or board
are required.

```sh
node ev.js init out/uart --template uart
node ev.js run out/uart
node ev.js verify out/uart
```

Open `out/uart/out/easyverify/index.html`. Select **Disconnected receiver**
and **Jump to timeout** to see the instruction and the pin levels. Lane A
still completes all twelve rows. The build also writes VCD waveforms and a
single [Python host packet](host/README.md#deploy-a-project-with-one-device-file).
For one engine use `--template spi`. For a distributed program use
`--template quorum`, `grant`, `prefix` or `ready`.

### Run the new experiments

Use Node 22 and Icarus Verilog with VVP on PATH. No npm packages are needed.

```sh
node demo/proof/build.js --check
node fpga/tang20k/blind/check.js
node fpga/tang20k/usb/check.js
node challenge/blind/run.js
node demo/fairness/check.js
node challenge/run.js --emit
node protocols/bridge/test.js
node protocols/usb/test.js
node protocols/usb/live/test.js
node protocols/ethernet/test.js --check
node fpga/tang20k/check.js
node fpga/tang20k/sim.js
node fpga/tang20k/cluster/check.js
node demo/showcase/check.js
node cluster/test.js
node cluster/rtl.js --ready
node fpga/tang20k/grant/check.js
node cluster/route/test.js
node cluster/route/bus/noise.js
```

## What if one device fails mid-transfer?

**One launch updates 16 RGBW pixels while exchanging 64 bytes in each direction over UART.** The light strip needs a precise stream of 512 bits. The serial peer decides when each frame starts. A single clock drives two independent programs, so even a bad UART stop bit leaves every LED pulse on schedule.

[Inspect the normal and damaged waveforms](https://github.com/EthanFeld/EasyVerify/tree/layout-audit)

Run `node protocols/burst/test.js` with Node.js 22 and Icarus Verilog. The [pin-level demo](protocols/burst/README.md) uses seven words of firmware for the LEDs and eleven for the 1 Mbaud UART. After loading data through the host port, the two programs finish in **38,741 clocks** (646 µs at 60 MHz). In a second run the UART stops on a deliberately damaged frame. The host can still read the preceding 13 bytes and every pixel finishes on time.

| Capability | Earlier two-lane design | With autonomous bursts |
|---|---|---|
| Data per launch | One shared TX byte | Up to 64 independent TX bytes per lane |
| Receive history | Last byte on each lane | Up to 64 indexed bytes per lane, retained through a peer fault |
| Between transactions | Host issues another RUN | Each engine advances at its own HALT with no extra clock |
| Program space | 64 words per lane | Same 64 words per lane, with separate data storage |

The same chip can instead read an I²C sensor while receiving UART, or use all four pins for a single SPI target. Only the firmware and host data change.

Download [the self-contained workbench](demo/EasyVerify.html) and open it locally. The default Reed program recreates a 151-instruction trace with nine words. Select a bar to inspect the machine code. Switch to SPI, UART, JTAG or addressable RGB, edit the program, and move the cursor over the waveform. The workbench models one engine. The dual-engine demonstration runs on actual RTL through the external loader interface.

Run the original interface tests and compile a JTAG image from the repository root.

```sh
node test/release.js
node protocols/duplex/test.js
node protocols/target/test.js
node ev.js compact protocols/flex/jtag.ev out/jtag
node ev.js quick protocols/flex/jtag.ev out/jtag.hex
node protocols/pack.js --check
```

The first command checks the [burst buffers](rtl/tb_burst.v) and [simultaneous I²C and UART](rtl/tb_mixed.v). The second exchanges asynchronous bytes in both directions. The third connects two copies of EasyVerify with different local clocks and checks both sides of an SPI transaction.

## Core protocol examples

| Program | Demonstration at a nominal 60 MHz | Words | Evidence |
|---|---|---:|---|
| UART 8N1 | Independent TX and RX with one launch, 115,200 baud nominal (115,163 achieved) | 9 + 10 | [Full-duplex wrapper test](protocols/duplex/README.md) |
| SPI | Controller, modes 0–3, simultaneous transmit and receive at 5 MHz | 7 | [Peer tests](protocols/serial/README.md) |
| SPI | Target, mode 0, dedicated link with a generated 1 or 2 MHz controller image | 18 | [Two-chip link](protocols/target/README.md) |
| I2C | Controller, nominal 100 and 400 kHz, write, read and repeated START register read | 46 / 38 / 64 | [ACK, NACK, stretching and deadline checks](protocols/i2c/README.md) |
| JTAG | One TAP, six-bit USER instruction, eight-bit data scan at 5 MHz | 30 | [TAP model](protocols/flex/README.md) |
| WS2812B-V5/W | One GRB pixel, runtime green with firmware-selected red and blue | 28 | [Pulse-width model](protocols/flex/README.md) |
| SK6812RGBW + UART | 16 RGBW pixels at 800 kbit/s and 64 full-duplex 8N1 exchanges at 1 Mbaud | 7 + 11 | [Simultaneous streams](protocols/burst/README.md) |

The original [17 loadable examples](protocols/images/manifest.json) are provided as little-endian binaries with hex and annotated listings. Run `node protocols/pack.js` to regenerate them, including the I2C examples whose ACK branches are linked after section compaction. The [host library](host/README.md) includes image validation and a paired UART example.

## How it works

Each lane has 64 writable words, an eight-bit rotating TX register, an eight-bit receive register and two 64-byte data stores. A STEP drives a value and enable mask for 1–512 clocks. It can sample once, rotate TX and close a hardware loop. WAIT, BRANCH and HALT supply the rest of the control flow. In single mode A owns all four pins. In paired mode A and B each own two. They start together, with either the ordinary shared launch byte or separate staged payloads. Each can wait, advance or time out while the other continues.

The host compiler moves rotations and finds repeated waveforms even when source instruction boundaries differ. A symbolic checker tracks original TX bits, output enables, ordered samples, deadlines and control flow. It can reject an incorrect rewrite without enumerating all input traces. The checker runs on the host, and the hardware executes only the selected image.

- On 244 additional generated programs, Compact fit all 244 into 64 words. The previous search fit 184. Three missed tighter optimization targets.
- A prepared reference reduced median host comparison time from 82.17 to 2.24 microseconds in the recorded benchmark. The numeric checker agreed with the detailed one on 16,863 comparisons.
- Four coding agents attempted 24 paired optimization tasks. Automatic compaction saved a median 2.058 seconds per pair. Feedback alone had a smaller effect and no feedback-enabled first attempt needed correction. See the [experiment report and raw data](trial/REPORT.md).

## Implementation status

The frozen [Tiny Tapeout build](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056) passed GDS, precheck and gate-level simulation. It uses **65.787% of the core** at 60 MHz, up from 40.704% before the four 64-byte stores. Worst setup and hold slacks were +4.156 ns and +0.085 ns. One buffer drives nine loads against a target of eight, including an antenna cell. See the [competition checklist](docs/competition.md), [three-corner experiment](timing) and [routed firmware jobs](https://github.com/EthanFeld/EasyVerify/actions/runs/51757736079).

The [routed verification report](https://github.com/EthanFeld/EasyVerify/tree/layout-audit) identifies each tested revision and its timing, utilization and electrical warnings. Check the [official build](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml) for the exact revision you use. Mapped cell area excludes placement and routing. Simulation does not establish measured silicon performance.

The host stages a bounded batch before launch. It cannot refill a running lane. Paired batches have equal row counts but independent schedules. I2C uses external pull-ups, and UART RX requires host bit reversal. See the [pin-level host protocol](rtl/README.md) and [verification limits and AI use](docs/verification.md).

## Source map

- [Tapeout sources](src) and [metadata](info.yaml) follow the [Tiny Tapeout IHP Verilog template](https://github.com/TinyTapeout/ttihp-verilog-template). The black-box tests in [rtl](rtl) share byte-identical source mirrors, checked by the release test.
- [Formal checks](formal/README.md) cover the engine transition rules. [Local mapped-cell results](results/cmos5l.json) record exact library input hashes.
- [Assembler and compiler](ev.js), [protocol generators](protocols), [original examples](examples), [demo](demo) and [earlier single-engine work](HISTORY.md) are included.
