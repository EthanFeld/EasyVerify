# EasyVerify routed verification

[Current chip sources](https://github.com/EthanFeld/EasyVerify/tree/main) · [ISA](https://github.com/EthanFeld/EasyVerify/blob/main/DESIGN.md) · [Competition guide](https://github.com/EthanFeld/EasyVerify/blob/main/docs/competition.md)

This branch holds additional checks for Tiny Tapeout artifacts. The design remains on `main`. The checks read the selected build without changing the design, its timing constraints or the Tiny Tapeout workflow.

## What is checked

[replay.js](replay.js) compares the named revision with its own `tt_submission` artifact. The workflow first checks that the two RTL files and physical configuration match the files in the artifact. It selects the IHP SG13CMOS5L models recorded in the submission, then compiles the same public-pin bench separately with RTL and with the routed functional netlist.

| Suite | Evidence |
|---|---|
| `images` | [All-image bench](tb_images.v) reads the 17 packaged programs. The runner checks each little-endian binary against its hex image and checks all declared lengths. The bench uploads through the external port, runs to completion, reads RX, aborts and checks release. Every recorded clock includes host data, control and pads, output data, output enables, status and RX. |
| `pins` | Three self-checking benches cover the loader, invalid images, independent lanes, WAIT expiry, reuse and I²C plus UART. The mixed test runs ten cases with both lane assignments, including stretching, NACK and a low stop bit. |
| `duplex` | Seven UART cases and mid-frame abort with the distributed 115200-baud images. The bench checks every active clock. The runner checks cycle counts, fault types and healthy raw receive bytes against the recorded peer data. |
| `spi1`, `spi2` | Two copies of each implementation exchange all 256 byte pairs selected by a permutation at each nominal SCLK rate, 1 or 2 MHz. Both test early deselection and a stopped clock before clean exchanges. The two endpoint clocks differ. |

[Pin decoders](decode.js) check the observed outputs against the protocol as well as comparing implementations. The current image bench returns a changing MISO byte (0x96) in all four controller modes and a USER1 response (0x4B, raw 0xD2) during the JTAG scan. The decoder measures both SPI directions, UART frames, I²C transactions including ACK ownership and repeated START, JTAG state transitions and LED pulse widths. It reuses the design's UART, TAP and pixel peer models. Each image has a negative control. After checking the clean capture it flips one bit in a copy of the captured data and checks that the decoder rejects the change. The change does not reach the simulated design. The runner also rejects duplicate, missing or unexpected firmware names.

Only the `images` suite emits a full per-clock trace. The other suites check their own assertions and compare result lines between implementations. A successful comparison shows agreement on these stimuli. Shared RTL and firmware errors can survive a comparison, so the suites also check expected values and independent peer behavior. The models are functional and use no SDF delays. The separate static timing reports supply setup and hold margins. No measurement here characterizes fabricated hardware.

## Reproduce

Run the commands below from a clean design checkout. Put this branch alongside it as `../layout-audit`. Install Node 22 and Icarus Verilog 13 with VVP. For an RTL-only check, omit the last two arguments. For a gate replay, unpack the matching `tt_submission` artifact and supply the selected PDK's `libs.ref` directory.

```sh
node ../layout-audit/replay.js images
node ../layout-audit/replay.js images /path/to/tt_submission/tt_um_easyverify.v /path/to/ihp-sg13cmos5l/libs.ref
```

Replace `images` with a suite from the table to run other checks. [Replay workflow](.github/workflows/replay.yaml) records the exact source revision and run number. [Electrical audit](.github/workflows/timing.yaml) reads the routed metrics, checks per corner, netlist, DEF connectivity and wire lengths from `GDS_logs`. GitHub's artifacts expire. The results below identify the exact runs and submission ZIPs for archived copies.

## Results for [2955e4d](https://github.com/EthanFeld/EasyVerify/tree/2955e4d08ad27aa992e5bcfb159c1f63a9f24b8e)

The [official Tiny Tapeout flow](https://github.com/EthanFeld/EasyVerify/actions/runs/51646662291) passed GDS, precheck and gate-level simulation on this revision. The [extracted reports](https://github.com/EthanFeld/EasyVerify/actions/runs/51669770922) show 40.04% core utilization with worst setup slack of +1.900 ns and worst hold slack of +0.081 ns across three corners at the 60 MHz target. There were no slew violations. Net690 reached 0.3134 pF against a 0.3000 pF limit, and ten nets exceeded the fanout target of eight. Four were clock nets and six included antenna protection cells. These are open electrical warnings even though timing and the official checks passed.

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

[Chrome run 51678186031](https://github.com/EthanFeld/EasyVerify/actions/runs/51678186031) loaded the self-contained HTML file for `2955e4d` with network access disabled. [The test](workbench.js) checked the 151-to-9-word example, listing selection, SPI mode 3, UART timeout and recovery, invalid assembly and reset. The waveform canvas painted and the page stayed within its viewport at 320, 390, 851 and 1440 CSS pixels. The run includes a screenshot at each width. To repeat locally, install Chrome, Node 22 and `playwright-core@1.56.1` in this audit checkout. Run `node workbench.js /path/to/design/demo/EasyVerify.html`.
