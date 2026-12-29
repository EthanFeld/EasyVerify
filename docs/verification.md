# What the hardware and firmware tests establish

## What survives 400 hidden tests?

The [HDQ trial](../challenge/hdq) preserves a failed blind submission,
its author's repair and a later timing control that matches every
held-out result. The [protocol proof](../challenge/hdq/proof.js) checks
the repair and finds an earliest-fall and late-release combination
that the control accepts in error. The [pin fixture](../challenge/hdq/tb.sv)
reproduces the difference. Run `node challenge/hdq/run.js` and compare
the [recorded RTL](../challenge/hdq/results.json) with the [three-read
routed subset](../challenge/hdq/routed.json).

## One edit, twelve later trades

The [exchange](../cluster/market/scale) connects 192 unmodified top-level
RTL instances. Three sessions cover all three trade prices, a book that
does not cross and recovery. Reproduce the public-pin checks and five
corrupted captures with `node cluster/market/scale/rtl.js`. The offline
[inspector](../demo/exchange/index.html) shows measured orders and grants
alongside reconstructed instruction paths. The 65,536-bot run uses
software tables. The [proof](../cluster/market/scale/formal) separately
covers arbitrary legal books and conditional service at every supported
size. The 77,170-feed enumeration concerns 64 traders and one neighborhood
of the reference feed.

## One program from specification to gates

Run `node ev.js demo --routed` with the [SPI walkthrough prerequisites](../formal/chain).
Follow the [recorded run](../demo/chain/index.html) or examine its
[machine-readable results](../formal/chain/results.json).

The SPI proof covers all 65,536 byte pairs across the allowed synchronized
timings, 17 missing transitions and eight premature deselections coincident
with a rising clock. Translation validation checks the specific 72 bytes.
The loader and core proofs connect those words to the RTL. A separate
controller replays all 26 scenarios and 25 immediate recoveries on RTL and
gates. The [routed equivalence proof](../formal/chain/gates) checks 6,269
next-state bits and 24 outputs, with arbitrary digital inputs and corresponding
state. It follows the clock through 933 buffers and checks all 6,269
asynchronous resets. The synchronous reset logic is part of the next-state
comparison. [Physical timing](../timing) is a separate analysis.

[I²C](../formal/i2c) exercises a second agreement between the source, firmware
image and public pins with a reactive, open-drain peer. The protocol model
varies stretching at each clock release. The pin replay includes NACKs, missing
clock releases and recovery. [USB CRC](../protocols/autonomous) checks a
different part of the chip, using both lanes to calculate packet checksums.
The [distributed USB link](../protocols/stream) connects the CRC, serializer,
listener and residue checkers in one public-pin simulation. The local
checks enumerate all 131,136 register/input transitions across the two
CRC widths, 20 framer descriptors and all 65,568 possible receive residues.
The integrated tests compare the pins of separately loaded wrappers.
Their scope is synchronous digital behavior with the packet format selected
at launch. The routed single-wrapper equivalence proof above does not
establish physical timing between chips.

## A concrete failure that four tests missed

For a distributed failure, see the [market proofs](../cluster/market/formal).
An exchange image missing a single output bit still publishes the right
price. The SAT counterexample and the [24-chip RTL bench](../cluster/market/tb.sv)
agree on the participant who misses the transfer. The
[timing checks](../cluster/market/formal/timing.js) separately show when
the order and fill samples are guaranteed to be valid.

The Vela program, T06, waits for an acknowledgment on P2. Flip bit 29 in word 5 and the engine waits on P0 instead. All four public examples still passed. On the first hidden pseudorandom pin stream with TX zero, the output at tick 29 was 8 instead of 10. The symbolic check rejected the pin change without having to find that stream.

That distinction matters in an optimizer. For Reed, T10, equivalent phases were split across different instruction boundaries. The earlier search needed 97 words, too many for this chip. The new pass merges constant symbolic drives and tracks all eight possible transmit orientations when placing rotations. A repeating eight-word body and one HALT now reproduce the 151-word expanded stream. A pass is allowed to change those boundaries only if it preserves every sample, wait and visible drive interval.

- [Detailed semantics and proof argument](../DESIGN.md)
- [Recorded examples of missed faults](../trial/results/coverage.json)
- [Paired experiments, clocks, failure cases and limitations](../trial/REPORT.md)

[Explore the Vela and Reed replays](../demo/proof). A further [1-Wire regression](../challenge#a-missed-error-worth-keeping) changes a timing boundary while preserving every observed transition in the nominal run. A shorter reset pulse separates the two programs.

## Tests after the hardware freeze

The [translation proof](../formal/translation) uses the exact source and
little-endian binary, a fresh source parser and a product graph that
allows different instruction boundaries. It shares its machine
equations with the independent SAT check of the RTL. All 45 baseline
images passed, including the I²C linker, looping 10BASE-T firmware
and the 194-to-64-word USB host. The compiler remains outside the
trusted proof code. The parser, graph construction and solvers are trusted.

The [sigrok experiment](../challenge/sigrok) applies the same translation
check to 101 further images. Unmodified upstream Python decoders run
through a local event adapter. They decoded RTL outputs for 101 cases
and 40 changed transactions. The [viewer](../demo/sigrok) connects
annotations to the actual transitions and the executed firmware.

| Test | Coverage and scope |
|---|---|
| [Twelve selected tasks](../challenge) | 216,135 nominal execution clocks, 12 visible mutants, one more masked by the nominal reset and three bad peers |
| [Second firmware author](../challenge/blind) | 30 scoped tasks, 90 held-out examples and 30 public examples. Two AI agents shared a workspace under instructions to keep the test code separate. |
| [UART-loaded programs](../fpga/tang20k/blind) | 154 physical runs at 60 MHz, including one damaged image per task and four timeout probes. The pin judge reads the recorded waveform. Peer signals are internal. |
| [USB control transfers](../fpga/tang20k/usb) | 113 host packets and 54 replies observed inside one FPGA. The FPGA provides the control endpoint. The external pin version has passed simulation and routing only. |
| [UART bridge](../protocols/bridge) | 262,144 interpreter combinations and a separate dual-lane 1,024-frame RTL test |
| [USB](../protocols/usb) | Two fixed low-speed transactions, ten good exchanges across five clock ratios, 408 negative trials |
| [Streaming USB](../protocols/usb/live) | The extended RTL suite checked 2,410 transmissions and nine injected receiver errors. Induction checks the preloaded serializer core with arbitrary synchronized input bits. CRC comes from the host. |
| [10BASE-T](../protocols/ethernet) | Two unchanged wrappers and an external MAC. Eight loopbacks and nine independently timed good frames passed. Twelve negative cases covered all seven rejection codes. Separate induction checks sampled line timing and CRC behavior. |
| [UART and voting on the Tang Nano 20K](../fpga/tang20k/cluster) | All 256 bytes crossed the physical UART. The recorded replies matched 2,048 decisions, a deliberate deadline miss and recovery. The two trees share one board clock. |
| [Tang Nano 20K hardware](../fpga/tang20k) | 32 serial polls, each with three snapshots of the internal bus experiment. All 96 matched simulated drive, interval and fault durations. No external USB peripheral was attached to the test bus. |
| [Distributed readiness](../cluster) | Composition over a regular tree, 60 RTL launch scenarios on up to 15 chips and bounded SAT on three preloaded cores. The proof needs bounded launch skew, link delay and a fixed clock frequency. |
| [Multiple clock domains](../cluster/fabric) | Up to [112 simulated wrappers](../cluster/fabric/large.md) and a separate seven-failure suite. Physical clock crossings and whole-system progress under unbounded stalls remain outside the result. |
| [End-to-end digital proof](../cluster/fabric/endtoend) | Six wrappers with single-row OR images and two-bit tags. Checks loading, votes, matching, delivery bounds in clock edges and stalls. Includes two deliberately broken designs. |
| [Arbitration and exclusive scans](../cluster/route/rtl.md) | 4,880 RTL rows with 46,896 leaf observations. The 64-client induction proof separately checks rotating priority and a bound on consecutive misses. |
| [Weighted service](../cluster/route) | Checks intervals on controller RTL including rollover. Four classes covering 1,048,576 clients require five reservation blocks. The large tree is represented by 21 checked roles. |
| [Paired transmitter and receiver](../cluster/route/bus) | Local induction on preloaded cores checks arbitrary payloads, sampled grant histories and receive framing. The RTL error sweep covers 256 joint error patterns on four final links. |
| [Shared UART hardware](../fpga/tang20k/grant) | Ten wrappers on a single 27 MHz board. All 240 internal frames and 16 idle slots matched over 256 physical requests. Faults are digitally injected on the last hop. |
| [Routed firmware](https://github.com/EthanFeld/EasyVerify/actions/runs/51757736079) | Functional cell models. USB runs three clean ratios per pair here. The larger fault sweep runs on RTL |
| [Delayed replay](../timing) | An independent test of selected paired and burst traffic with SDF-derived propagation delays |

## Checks at different levels

| Level | What runs | Boundaries |
|---|---|---|
| Translation | A detailed symbolic checker and a separate numeric encoding compare packed words. They agreed on 16,863 comparisons. | Both share the block parser. Conservative matching can reject equivalent restructurings. |
| Negative controls | All 3,648 single-bit flips across 12 T-series images. 1,260 malformed, 51 equivalent, 2,228 caught in public examples, 109 more confirmed in hidden traces. | A constructed distribution of errors. |
| Protocol behavior | Separate peer code observes time, levels, enable masks, serial data and error paths in the programmed engine. | Synchronized digital inputs. No analog timing model. |
| Core RTL | Icarus compares pins, RX and execution state each cycle against test traces. | The protocol suites replay selected cases. Counts overlap software cases. |
| Wrapper | External pin tests exercise reset, malformed images, echo, sticky errors, both directions of pairing, independent completion, faults, abort and re-use. A UART peer sends independent data while TX runs. | The black-box benches do not check internal signals. |
| Formal | Yosys proves 43 one-edge assertions about the core, including chained HALT, and finds a recovery witness. | Scope is one engine. No universal proof of the loader, timing or protocol compliance. |
| Mapped logic | Yosys and ABC map the full top using IHP CMOS5L cells. The host, pair and mixed-protocol tests all pass on the resulting functional netlist. | No extracted delays or routing. |

## What 64 autonomous rows change

The [two-stream test](../protocols/burst/README.md) sends three independent sequences through the pins. A emits all 512 bits for 16 RGBW pixels on a fixed 75-clock bit period. B receives 64 bytes at irregular start times and shifts out 64 preloaded replies. No host command intervenes. A finishes at 38,400 clocks and B at 38,741. Counting both separately would take 77,141 execution clocks. This comparison excludes setup, LED reset time and readback.

The second run changes just the stop level on UART byte 14. B must release its output and expose the first 13 results. The check compares every LED drive and enable against the original schedule, including after the fault. This catches a shared progress counter or global halt that a successful transfer could miss.

The [burst bench](../rtl/tb_burst.v) also exercises one-word programs that complete one row per clock, two unequal schedules, early abort, reuse, invalid lengths and deselection. The [Python bridge](../host/test_rtl.py) clocks actual driver calls against Icarus, including UART loopback and a partial failure on the opposite lane. The [official wrapper test](../test/test.py) exchanges 64 distinct full-duplex SPI frames and reads their results in a different order.

## Protocol regression record

| Suite | Software cases | Core RTL replays | Replay clocks |
|---|---:|---:|---:|
| [UART and SPI](../protocols/serial/results.json) | 5,798 | 1,101 | 601,341 |
| [I2C](../protocols/i2c/results.json) | 1,730 | 62 | 596,544 |
| [JTAG and RGB](../protocols/flex/results.json) | 2,048 | 1,040 | 1,006,736 |
| Total | 9,576 | 2,203 | 2,204,621 |

The [duplex test](../protocols/duplex/README.md) separately checked 100,621 execution clocks at the wrapper. One case starts the transmit and receive frames on the same clock. A transmits 0xA3, while the external peer sends 0x96. B returns raw 0x69. The host reverses the bits to obtain 0x96. The two failure cases check a low stop and missing start. An additional mid-frame abort exercises re-use.

### Different protocols on one chip

The [mixed bench](../rtl/tb_mixed.v) loads the 64-word, 400 kHz I2C register read and 10-word, 115200 baud UART receiver through the host interface. The two peers have independent schedules. The I2C peer checks which device owns SDA on each clock and recognizes a repeated START and a final NACK. The UART sender uses a fractional 520⅚ clocks per bit while the receiver uses 521. Every run checks combined busy, done and fault flags and all healthy receive bytes.

| I2C peer | UART peer | What the bench checks |
|---|---|---|
| Returns 0x96 without stretching | Sends 0x37 | UART finishes first |
| Stretches 213 clocks and returns 0x00 | Sends 0xFF after a longer idle interval | I2C finishes first |
| Rejects the first address | Sends 0xC1 | STOP and I2C fault while UART continues |
| Stretches 3,200 clocks and returns 0xA5 | Holds the stop bit low | UART fault while I2C continues |
| Returns 0xFF | Sends 0x4B | Both recover on a new launch without reloading |

Swapping the images and the external wiring doubles the five cases to ten. They cover 66,644 execution clocks. The pin model assumes ideal pull-ups. These cases are separate from the core replay totals above.

### Two chips, opposite roles

The [SPI target test](../protocols/target/README.md) connects two full wrappers running at different clock rates. A 7-word controller and an 18-word target exchange 512 byte pairs across two SCLK rates. Wire checks cover direction, select, framing and bit values. Four injected failures exercise early deselection and a stopped clock. A stalled clock can delay MISO release, so the example uses a dedicated link.

## Repeat the checks

Run from the project root. Use Node 22, Icarus Verilog and VVP. Python 3 exercises the host transport. The EDA test additionally uses Yosys with ABC and support for `chformal -lower`.

```sh
node test/release.js
node protocols/pack.js --check
python3 -B host/test_host.py
python3 -B host/test_rtl.py
node protocols/burst/test.js
node protocols/duplex/test.js
node protocols/target/test.js
node protocols/serial/test.js --rtl
node protocols/i2c/test.js --rtl
node protocols/flex/test.js --rtl
node test/suite.js --rtl
node test/eda.js
node trial/verify.js
node trial/coverage.js
node demo/smoke.js
```

The [cocotb 2.1 wrapper test](../test/test.py) exercises the loader, WAIT deadline, paired outputs, separate RX registers, return to four-pin operation and two SPI replies. [Native RTL simulation](https://github.com/EthanFeld/EasyVerify/actions/workflows/test.yaml) and [post-route simulation](https://github.com/EthanFeld/EasyVerify/actions/workflows/gds.yaml) use the same test. The latter uses the netlist and PDK from the Tiny Tapeout build.

## AI use

For the streaming USB experiment, AI agents implemented the firmware
generators, wire checkers and serializer proof. They also built the FPGA
fixture, capture page, independent replay and video. The board results
are measured. The original streaming sweep is simulated. The later
control-transfer capture measures the digital USB pair on the FPGA.

For the optional multi-chip experiments, AI agents implemented the
program generator, binary checker, external controllers, formal harnesses
and integration tests. The same project defined the timing assumptions
and evaluated the results. The largest multi-clock run used simulated RTL.

Ethan Feldman directed the project. AI coding agents wrote and revised the Verilog, firmware, optimizer, host software, tests and documentation. Separate agents implemented wire specifications and protocol peers. Agents also generated the post-layout pool, firmware, independent monitor code, USB compiler survey, interactive replay, SDF adapter and FPGA fixture. GitHub supplied the run ID used for the draw. The experiment was designed by the project, without an external judge. Other agents attempted the timed optimization challenges without access to hidden results through the trial interface. The experiments measure these agents on supplied programs. They cannot establish general human productivity gains. The generated tests and design may share assumptions, so this repository retains the inputs, counterexamples, limits and runnable checks.
