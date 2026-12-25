# EasyVerify routed verification

[Current chip sources](https://github.com/EthanFeld/EasyVerify/tree/main) · [ISA](https://github.com/EthanFeld/EasyVerify/blob/main/DESIGN.md) · [Competition guide](https://github.com/EthanFeld/EasyVerify/blob/main/docs/competition.md)

This branch holds additional checks for Tiny Tapeout artifacts. The design remains on `main`. The checks read the selected build without changing the design, its timing constraints or the Tiny Tapeout workflow.

## Two streams from one launch

[Download the standalone waveform viewer](https://raw.githubusercontent.com/EthanFeld/EasyVerify/layout-audit/EasyVerify-Streams.html) and open the HTML file locally. Select **Bad stop bit** and then **Normal traffic**. At clock 8,490 the failed frame shows the UART driver release TX. In both captures lane A continues to drive the same pixel stream. Use the clock slider or select any pixel to inspect its bits.

![Side-by-side timing for simultaneous RGBW and UART, including an isolated UART fault](overlap.svg)

[Design e6abe64](https://github.com/EthanFeld/EasyVerify/tree/e6abe648d8edd127b446b3f72a11e88cd9315461) · [Demonstration firmware and bench](https://github.com/EthanFeld/EasyVerify/tree/e6abe648d8edd127b446b3f72a11e88cd9315461/protocols/burst) · [Host driver](https://github.com/EthanFeld/EasyVerify/tree/e6abe648d8edd127b446b3f72a11e88cd9315461/host)

[The recorder](observe.v) samples the fixture's public connections for 44,400 clocks in each of two RTL runs. [The decoder](capture.js) reads the observed pulses and serial data, checks all 16 RGBW pixels, the staged replies and incoming bytes, and compares DIN on every clock. The UART replies are preloaded. The timeline ends at DONE, near the middle of the final stop bit. The 77,141-clock figure adds the two schedules for comparison. The benchmark compares the two schedules on the expanded design.

To reproduce the viewer and chart, check out the named design revision, put this audit checkout alongside it, then run `node ../layout-audit/capture.js` from the design root. With Node 22, Git, Icarus and VVP, this compares both files byte for byte. Use `--build` to regenerate them. The [viewer checks](.github/workflows/streams.yaml) run offline interactions in Chrome.

## Routed results for [e6abe64](https://github.com/EthanFeld/EasyVerify/tree/e6abe648d8edd127b446b3f72a11e88cd9315461)

[Official GDS, gate test and precheck](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056) · [Electrical reports](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339042) · [Six additional simulations](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035) · [Verification source](https://github.com/EthanFeld/EasyVerify/tree/ac68cb50312b1d12dd5c5a4a1fe11e835d425957)

The four new byte arrays and sequencing logic raise utilization by **25.08 percentage points** inside the same 8×4 core. Both designs target 60 MHz with a 16.666 ns period. Mapped cell area is the local pre-layout estimate. Utilization comes from the physical flow and includes its added buffers and timing repairs.

| Metric | Shared launch byte · 8be93a1 | Autonomous bursts · e6abe64 |
|---|---:|---:|
| Writable program bits | 4,096 | 4,096 |
| Buffered TX and RX bits | 0 | 2,048 |
| Local mapped area | 0.333 mm² | 0.510 mm² |
| Routed core utilization | 40.704% | 65.787% |
| Worst setup slack | +3.304 ns | +4.156 ns |
| Worst hold slack | +0.066 ns | +0.085 ns |
| Drivers over the fanout target | 4 | 1 |
| Maximum capacitance or slew violations | 0 | 0 |

The [GDS job](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056/job/159934201849) reported zero detailed routing, Magic DRC and LVS errors. [Precheck](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056/job/159965186454) passed. **One fanout warning remains.** Buffer `fanout1213` drives eight logic inputs and antenna protection cell `ANTENNA_29` on the 429.625 µm net `net1213`. Its total of nine exceeds the target of eight. The same driver appears at all three corners.

| Process, supply and temperature | Setup | Hold |
|---|---:|---:|
| Fast, 1.32 V, −40 °C | +8.312 ns | +0.085 ns |
| Typical, 1.20 V, 25 °C | +7.532 ns | +0.263 ns |
| Slow, 1.08 V, 125 °C | +4.156 ns | +0.570 ns |

[RTL](https://github.com/EthanFeld/EasyVerify/actions/runs/51735537664) and [official gate-level simulation](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056/job/159965186522) passed the same external interface test. It launches 64 SPI frames in one batch and reads back each reply out of order. The [documentation](https://github.com/EthanFeld/EasyVerify/actions/runs/51735537798), [host and firmware regressions](https://github.com/EthanFeld/EasyVerify/actions/runs/51735537717) and [offline viewer checks](https://github.com/EthanFeld/EasyVerify/actions/runs/51736140306) also passed.

| Routed suite | Result at the expanded revision |
|---|---|
| [Two streams](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035/job/159965575937) | RTL and routed pin captures agreed for all 88,800 clocks across a clean run and a low UART stop bit. All 16 pixels completed both times. |
| [All packaged images](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035/job/159965575545) | Zero differences in 253,304 sampled clocks for the 17 programs. The decoders rejected all 17 deliberately corrupted traces. |
| [External ports](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035/job/159965575893) | The host, pair, 64-slot burst and mixed I²C plus UART benches passed. The mixed test checked 10 cases in 66,644 execution clocks. |
| [Paired UART](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035/job/159965575959) | Seven cases and a separate abort and reuse check passed. |
| [1 MHz](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035/job/159965575924) and [2 MHz](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035/job/159965575845) SPI | Both chips exchanged all 256 selected byte pairs at each rate and recovered from two injected faults per rate. |

| Artifact | SHA-256 |
|---|---|
| `tt_submission` ZIP | `c1cefd66131a76b80e521e9b2c4fe9d83458dcd1b0dd9e1215552def7ff85b70` |
| Routed `tt_um_easyverify.v` | `d4636fefdc2eca9784ebc6446fbbf5dce523c61cdb9404ddc7c0aa05522ece05` |

## Earlier results for [8be93a1](https://github.com/EthanFeld/EasyVerify/tree/8be93a1f1a532704a568357aac030dfba3a0fcaa)

[Official flow](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989237) · [Electrical reports](https://github.com/EthanFeld/EasyVerify/actions/runs/51680955693) · [Routed replay](https://github.com/EthanFeld/EasyVerify/actions/runs/51680955754) · [Audit source](https://github.com/EthanFeld/EasyVerify/tree/9d2d0ccbde458a8a34ba9bf1eb8c93fddd460f75)

The 350 µm repair setting let the resizer insert 892 buffers on 688 nets. [The change](https://github.com/EthanFeld/EasyVerify/compare/2955e4d...8be93a1) kept the RTL, clock constraint, firmware and project size fixed. The extra buffering cleared the capacitance violation and reduced the fanout count. It also increased core utilization by 0.67 percentage points and cost 0.016 ns of hold margin.

| Routed metric | Original 2955e4d | Revised 8be93a1 |
|---|---:|---:|
| Core utilization | 40.04% | 40.70% |
| Worst setup slack at 16.666 ns | +1.900 ns | +3.304 ns |
| Worst hold slack | +0.081 ns | +0.066 ns |
| Unique drivers exceeding the load limit | 1 | 0 |
| Unique drivers exceeding the fanout target | 10 | 4 |
| Slew violations | 0 | 0 |

**Four clock buffers remain above the fanout target.** Each drives 16 inputs against a target of eight. All four are `sg13cmos5l_buf_8` clock-tree drivers. The same drivers appear in each of the three reports. The setup, hold, maximum capacitance and slew checks passed. The detailed router, Magic DRC and LVS each reported zero errors.

| Process, supply and temperature | Setup | Hold |
|---|---:|---:|
| Fast, 1.32 V, −40 °C | +8.843 ns | +0.066 ns |
| Typical, 1.20 V, 25 °C | +8.138 ns | +0.232 ns |
| Slow, 1.08 V, 125 °C | +3.304 ns | +0.526 ns |

The [GDS build](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989237/job/159719704167), [precheck](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989237/job/159755646605) and [gate-level test](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989237/job/159755646669) passed. The [RTL test](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989158), [documentation build](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989145) and [firmware regressions](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989165) also passed on this exact commit. All five additional replay jobs passed on the new routed netlist.

| Test | Result |
|---|---|
| [Image replay](https://github.com/EthanFeld/EasyVerify/actions/runs/51680955754/job/159755992060) | 17 of 17 images, zero differences in 253,304 sampled clocks, 17 of 17 corruptions rejected |
| [Host, lane and mixed protocols](https://github.com/EthanFeld/EasyVerify/actions/runs/51680955754/job/159755991848) | Loader and error recovery passed. All 10 I²C plus UART cases passed across 66,644 execution clocks. |
| [Paired UART](https://github.com/EthanFeld/EasyVerify/actions/runs/51680955754/job/159755991960) | Seven cases over 100,621 execution clocks plus abort and reuse |
| [1 MHz](https://github.com/EthanFeld/EasyVerify/actions/runs/51680955754/job/159755991446) and [2 MHz](https://github.com/EthanFeld/EasyVerify/actions/runs/51680955754/job/159755991946) two-chip SPI | All 512 exchanges passed. Both speeds recovered after early deselection and a stopped clock. |

The image trace includes 239,698 execution clocks and 13,606 clocks of host and control activity. These are functional simulations with static timing checked separately. The results do not establish physical board timing.

| Artifact | SHA-256 |
|---|---|
| `tt_submission` ZIP | `0409296e7530923833f7036351d0832f40eaed388de0813ab8c64ef0d9d1961f` |
| Routed `tt_um_easyverify.v` | `7e613b582f53314ef43cff7cb2840273364a52ff6d3823ddeba02808b285689b` |

## What is checked

[replay.js](replay.js) compares the named revision with its own `tt_submission` artifact. The workflow first checks that the two RTL files and physical configuration match the files in the artifact. It selects the IHP SG13CMOS5L models recorded in the submission, then compiles the same public-pin bench separately with RTL and with the routed functional netlist.

| Suite | Evidence |
|---|---|
| `images` | [All-image bench](tb_images.v) reads the 17 packaged programs. The runner checks each little-endian binary against its hex image and checks all declared lengths. The bench uploads through the external port, runs to completion, reads RX, aborts and checks release. Every recorded clock includes host data, control and pads, output data, output enables, status and RX. |
| `pins` | Four self-checking benches cover the loader, invalid images, independent lanes, WAIT expiry, reuse, I²C plus UART and 64-row burst mode. The mixed test runs ten cases with both lane assignments, including stretching, NACK and a low stop bit. |
| `streams` | A separate recorder compares changes in DIN, UART RX, TX, TX output enable, timeout and busy from both implementations. The decoder checks the two sequences against the offline viewer and the chart. |
| `duplex` | Seven UART cases and mid-frame abort with the distributed 115200-baud images. The bench checks every active clock. The runner checks cycle counts, fault types and healthy raw receive bytes against the recorded peer data. |
| `spi1`, `spi2` | Two copies of each implementation exchange all 256 byte pairs selected by a permutation at each nominal SCLK rate, 1 or 2 MHz. Both test early deselection and a stopped clock before clean exchanges. The two endpoint clocks differ. |

[Pin decoders](decode.js) check the observed outputs against the protocol as well as comparing implementations. The current image bench returns a changing MISO byte (0x96) in all four controller modes and a USER1 response (0x4B, raw 0xD2) during the JTAG scan. The decoder measures both SPI directions, UART frames, I²C transactions including ACK ownership and repeated START, JTAG state transitions and LED pulse widths. It reuses the design's UART, TAP and pixel peer models. Each image has a negative control. After checking the clean capture it flips one bit in a copy of the captured data and checks that the decoder rejects the change. The change does not reach the simulated design. The runner also rejects duplicate, missing or unexpected firmware names.

The `images` suite emits a full per-clock trace. The `streams` suite stores transitions at clock resolution. The other suites check their own assertions and compare result lines between implementations. A successful comparison shows agreement on these stimuli. Shared RTL and firmware errors can survive a comparison, so the suites also check expected values and independent peer behavior. The models are functional and use no SDF delays. The separate static timing reports supply setup and hold margins. No measurement here characterizes fabricated hardware.

## Reproduce

Run the commands below from a clean design checkout. Put this branch alongside it as `../layout-audit`. Install Node 22 and Icarus Verilog 13 with VVP. For an RTL-only check, omit the last two arguments. For a gate replay, unpack the matching `tt_submission` artifact and supply the selected PDK's `libs.ref` directory.

```sh
node ../layout-audit/replay.js images
node ../layout-audit/replay.js images /path/to/tt_submission/tt_um_easyverify.v /path/to/ihp-sg13cmos5l/libs.ref
```

Replace `images` with `pins`, `duplex`, `spi1` or `spi2` to run the other bench suites. For `streams`, use `node ../layout-audit/capture.js` with the same optional netlist and library arguments. [Replay workflow](.github/workflows/replay.yaml) records the exact source revision and run number. [Electrical audit](.github/workflows/timing.yaml) reads the routed metrics, checks per corner, netlist, DEF connectivity and wire lengths from `GDS_logs`. GitHub's artifacts expire. The result tables identify the exact runs and submission ZIPs for archived copies.

## Baseline for [2955e4d](https://github.com/EthanFeld/EasyVerify/tree/2955e4d08ad27aa992e5bcfb159c1f63a9f24b8e)

The [official Tiny Tapeout flow](https://github.com/EthanFeld/EasyVerify/actions/runs/51646662291) passed GDS, precheck and gate-level simulation on this revision. The [extracted reports](https://github.com/EthanFeld/EasyVerify/actions/runs/51669770922) show 40.04% core utilization with worst setup slack of +1.900 ns and worst hold slack of +0.081 ns across three corners at the 60 MHz target. There were no slew violations. Net690 reached 0.3134 pF against a 0.3000 pF limit, and ten nets exceeded the fanout target of eight. Four were clock nets and six included antenna protection cells. The revised layout above removed this load violation and six of the ten fanout warnings.

All five jobs passed in the [active-response replay](https://github.com/EthanFeld/EasyVerify/actions/runs/51678749040) using [audit revision a8673c0](https://github.com/EthanFeld/EasyVerify/tree/a8673c0b57286df53c2f83d889f3a28a1e032a6c).

| Test | RTL and routed results |
|---|---|
| All 17 packaged images | Zero differences over 253,304 sampled clocks, including 239,698 execution clocks and 13,606 host and control clocks |
| Loader and lane control | Host and paired-engine checks passed, including malformed programs and recovery |
| I²C plus UART | All 10 mixed cases passed across 66,644 execution clocks |
| Paired UART | Seven cases over 100,621 execution clocks and a mid-frame abort and reuse check |
| Two-chip SPI | 256 full-duplex exchanges at each of 1 and 2 MHz, plus two injected faults and recovery at each rate |

In the [earlier comparison](https://github.com/EthanFeld/EasyVerify/actions/runs/51676454059), constant-high MISO and TDO inputs could have hidden sampling mistakes. In the active-response test all four SPI controllers received 0x96, JTAG returned 0xD2 before host bit reversal, and the pin decoders rejected all 17 deliberately corrupted captures. See the [image log](https://github.com/EthanFeld/EasyVerify/actions/runs/51678749040/job/159748703710) and the [separate protocol tests](https://github.com/EthanFeld/EasyVerify/tree/2955e4d08ad27aa992e5bcfb159c1f63a9f24b8e/protocols).

| Artifact | SHA-256 |
|---|---|
| `tt_submission` ZIP | `3d7befd6e38b475723e61e0eaa1dc2988065564f108262767683996c3fe41fc0` |
| Routed `tt_um_easyverify.v` | `2427063fb6092ac4386f6b3a51575b63741fb4c9d1e055d20e6d66abea5b4134` |

## Offline demo

[Chrome run 51678186031](https://github.com/EthanFeld/EasyVerify/actions/runs/51678186031) loaded the self-contained HTML file for `2955e4d` with network access disabled. The demo files are unchanged in `8be93a1`. [The test](workbench.js) checked the 151-to-9-word example, listing selection, SPI mode 3, UART timeout and recovery, invalid assembly and reset. The waveform canvas painted and the page stayed within its viewport at 320, 390, 851 and 1440 CSS pixels. The run includes a screenshot at each width. To repeat locally, install Chrome, Node 22 and `playwright-core@1.56.1` in this audit checkout. Run `node workbench.js /path/to/design/demo/EasyVerify.html`.
