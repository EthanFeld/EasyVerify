# Twelve tasks after layout

For the separate [blind HDQ read](hdq), an AI programmer worked
without tools on one unfamiliar protocol. The trial preserves a
failed first submission, a two-line repair and a counterexample
that distinguishes two programs with perfect test scores.

**12 of 12 passed on the frozen RTL.** These are specific wire operations.
They range from sampling a microphone bitstream to impersonating a weighing
converter. The source expands to 771 instructions across twelve separate
programs. The twelve images occupy 231 words in aggregate, with a maximum
of 36 words in any one load. Five sources exceed the 64-word store.

## Reproduce the selection

1. Check the [published plan](https://github.com/EthanFeld/EasyVerify/tree/5df8f63e4e741f22f4f53128dbea033dd99332ef/challenge).
   It commits the pool, selection rule and pass conditions before the draw.
2. Read the run ID in [the first GDS push for that commit](https://github.com/EthanFeld/EasyVerify/actions/runs/51756246359).
3. Run the commands below from the repository root with Node 22 and Icarus Verilog.

```sh
node challenge/draw.js 51756246359
node challenge/run.js --emit
```

The first command checks seven Git blob IDs against [the frozen design](https://github.com/EthanFeld/EasyVerify/tree/e6abe648d8edd127b446b3f72a11e88cd9315461).
The second rebuilds each program with both equivalence checks, pushes the
bytes through the wrapper's host pins and checks the observed behavior against
[the report](results.json). It emits the source, listing, hex, little-endian
binary and raw payload files in `out/draw`. Use ordinary RUN for empty
`.rows` files. Otherwise arm a single-lane burst and push those bytes first.
See the [command sequence](../rtl/README.md). Use `--save` only when
intentionally regenerating the report.

## What each test establishes

The FPGA project uses a separate USB experiment. The measurements below
come from digital simulation. All pins use local numbers. Clock rates assume
a 60 MHz input except for RC-5 and Wiegand, where the external clock is slower.

| Task and reference | Expanded → loaded | Pins and observed operation | Boundary |
|---|---:|---|---|
| [Microwire](https://ww1.microchip.com/downloads/en/devicedoc/20001749k.pdf) | 47 → 16 | DI, CLK, CS, DO on P0–3. READ byte 0xB6 from address 0x35 at 500 kHz | Scripted peer returns one byte with 200 ns delay |
| [PS/2](https://www.nxp.com/docs/en/reference-manual/DRM014.pdf) | 33 → 12 | P0 data, P1 clock. Receive 0x6B at varying periods, check start and stop | Skip parity, reverse RX bit order on host |
| [I²S](https://www.nxp.com/docs/en/user-manual/UM11732.pdf) | 68 → 32 | P0 data, P1 bit clock, P2 WS. Decode 0x96AC and 0x53E1 one bit after each WS edge | One stereo frame at 1.5 MHz bit clock |
| [RC-5](https://www.ti.com/lit/an/slaa644b/slaa644b.pdf) | 30 → 16 | P0 biphase envelope for address 5, command 33. Core at 500 kHz | External 36 kHz carrier required |
| [WS2801](https://cdn-shop.adafruit.com/datasheets/WS2801.pdf) | 120 → 33 | P0 data, P1 clock. Pixel 25 A7 49, then 600 µs low clock | One precompiled pixel |
| [Wiegand-26](https://www.hwpro.cz/oc/image/catalog/datasheets/HW0398.pdf) | 53 → 25 | Active-low P0 D0, P1 D1. 48 µs pulses every 2 ms, facility 23, card 50338. Core at 250 kHz | Host computes both parity bits, external pull-ups |
| [1-Wire](https://www.analog.com/media/en/technical-documentation/data-sheets/ds2450.pdf) | 81 → 14 | P0 open drain, 500 µs reset, 30 µs gap, 120 µs presence | Checks two reset levels with a pull-up, no continuous glitch filter or ROM command |
| [MIDI](https://midi.org/wp-content/uploads/wpforo/default_attachments/1709416667-ca33-MIDI-10-Electrical-Specification-Update.pdf) | 41 → 9 | P0 31,250 baud, 8N1. Note On bytes 90 3C 60 | Three staged bytes, digital TX only |
| [APA102](https://www.pololu.com/product/2555) | 194 → 36 | P0 data, P1 clock. Start, brightness 15, BGR 13 2B 57 and 32 end clocks | One precompiled pixel |
| [PDM](https://www.infineon.com/assets/row/public/documents/30/49/infineon-im72d128-datasheet-en.pdf) | 17 → 5 | P0 2 MHz clock, P1 data. Eight RX rows retain 64 rising-edge samples | Peer presents data during low phase. No filtering |
| [HX711](https://cdn.sparkfun.com/assets/0/2/7/d/1/HX711_datasheet.pdf) | 78 → 30 | P0 DOUT follows 25 external P1 clock pulses. Sample 0x33CCAA, final high | Converter role, fixed sample, 25-pulse selection only |
| [Manchester](https://www.analog.com/media/en/technical-documentation/application-notes/EE-269.pdf) | 9 → 3 | P0 at 10 Mbit/s for 256 bits including preamble, SFD, addresses and sample data | Host packs two half-bit levels per bit into 64 rows. Partial Ethernet frame, no FCS, PHY or receiver |

## A missed error worth keeping

The first 1-Wire mutation shortened one STEP by a clock. The loop visits it
14 times. After a long reset, the engine still waits for the external release,
so **every observed pin transition, the final RX and the completion time
agree**. The checker rejects the change because it moves a level check before
that wait. Release the wire after 28,792 clocks, just short of 480 µs.
The original program faults and stays off the bus. The mutant answers.

[The runner](run.js) preserves that result as a regression. For
each task it also flips a live field in a loadable image, checks that the
symbolic comparison rejects it, and proves the pin monitor notices the
change by actually executing it. Separate bad-peer runs cover a low PS/2
stop, short 1-Wire reset and missing HX711 selection pulse.

[Programs](programs.js) build firmware. [Monitors](monitors.js) import no
ISA code and check pin intervals, reconstructed fields and readback.
[The fixture](pads.v) uses only top-level ports. The project authors also
wrote these expectations, so shared specification errors are possible.
The project chose the pool. GitHub assigned the seed. No claim is made
about a random protocol drawn from outside these sixteen tasks.
