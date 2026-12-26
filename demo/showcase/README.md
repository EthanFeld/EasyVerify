# EasyVerify in three minutes

Download [EasyVerify.mp4](EasyVerify.mp4) or open [index.html](index.html)
locally and choose Play. The presentation
is silent, self-contained and works offline. The chapter menu and the
time ruler let you skip to a particular experiment. Space toggles playback,
and the left and right arrows move five seconds while the canvas has focus.

| Time | Experiment | What the image represents |
|---|---|---|
| 0:00 | [One chip](../../docs/submission.md) | The chip drawing and traces introduce the project. They are illustrations. |
| 0:08 | [Two programmable engines](../../DESIGN.md) | Program and payload capacity in paired mode. The moving light represents independent execution. |
| 0:21 | [UART bridge](../../protocols/bridge) | Timing diagram for the example byte 0x41 and an XOR mask of 0x20 at 60 MHz. |
| 0:36 | [Fault isolation](../../protocols/burst) | A schematic replay of the low stop bit case. The bar lengths show completed work. |
| 0:50 | [Compaction](../proof) | Word counts for Reed and the fixed [USB host](../../protocols/usb) transaction. |
| 1:03 | [A one-bit error](../proof) | The first 40 P1 output values in each Vela RTL trace for the fifth input. |
| 1:18 | [Post-layout draw](../../challenge) | The actual 12 selected operations. Bars show words used out of 64. |
| 1:33 | [Fixed USB exchange](../../fpga/tang20k) | Drive times decoded from the board capture. The USB signals stay inside the FPGA. Packet contents, stuffing and CRC are built into the firmware. |
| 1:46 | [Streaming USB](../../protocols/usb/live) | A diagram of the first stuffed zero in DATA0 FF. This separate RTL experiment implements live line coding. The host supplies the CRC. |
| 2:00 | [Tree verification](../../cluster) | A teaching diagram for eight leaves and the number of proof cases in a regular 4,096-leaf template. |
| 2:15 | [End-to-end proof](../../cluster/fabric/endtoend) | An illustrative sequence through two three-wrapper groups. The digital safety proof covers one row and two-bit tags, including independent clock interleavings. The monitors and join are external to the ASIC. |
| 2:30 | [Physical UART on the Tang Nano 20K](../../fpga/tang20k/cluster) | A replay of 256 captured replies on a single 27 MHz board clock. Each square indicates how many of eight rotations returned a positive decision. Repeating FF deliberately triggers a deadline violation. The next byte confirms recovery. |
| 2:51 | [Try it](../proof/index.html) | Open the interactive experiment and reproduce the draw. |

## Check the evidence

Run `node demo/showcase/check.js` from the repository root with Node 22.
This compares the plotted outputs to the saved RTL traces, checks every
entry in the draw table, checks the USB symbol diagram and decodes the
drive counts in all 32 archived USB polls. It also compares the 2,048
decisions in the [physical UART recording](../../fpga/tang20k/cluster/EVB-20261226185656490.json)
to an independent rotation calculation, checks the injected fault and
recovery, and exercises the player against a mock canvas at every whole
second. The linked experiments provide their own regression tests.

## Export a silent H.264 video

The optional Windows renderer uses the same drawing commands as the browser.
It uses GDI+ for text and shapes and Windows Media Foundation for H.264.
From the repository root in a Visual Studio x64 developer command prompt
with the Windows SDK installed, run the following.

```bat
node demo/showcase/check.js --video
cd out\showcase
cl /nologo /EHsc /std:c++17 /O2 ..\..\demo\showcase\render.cpp
render.exe showcase.frames EasyVerify.mp4
```

The output runs for 180 seconds at 1280 × 720, 20 frames per second.
The encoder reopens the resulting file to verify the decoded frame count,
timestamps, dimensions and time ruler. Use `render.exe --verify EasyVerify.mp4`
to repeat just the decode. To inspect one PNG per chapter instead, generate
the command file with `--stills` in place of `--video` and run
`render.exe showcase.frames --still` in the output directory.
