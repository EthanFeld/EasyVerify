# What the hardware and firmware tests establish

## A concrete failure that four tests missed

The Vela program, T06, waits for an acknowledgment on P2. Flip bit 29 in word 5 and the engine waits on P0 instead. All four public examples still passed. On the first hidden pseudorandom pin stream with TX zero, the output at tick 29 was 8 instead of 10. The symbolic check rejected the pin change without having to find that stream.

That distinction matters in an optimizer. For Reed, T10, equivalent phases were split across different instruction boundaries. The earlier search needed 97 words, too many for this chip. The new pass merges constant symbolic drives and tracks all eight possible transmit orientations when placing rotations. A repeating eight-word body and one HALT now reproduce the 151-word expanded stream. A pass is allowed to change those boundaries only if it preserves every sample, wait and visible drive interval.

- [Detailed semantics and proof argument](../DESIGN.md)
- [Recorded examples of missed faults](../trial/results/coverage.json)
- [Paired experiments, clocks, failure cases and limitations](../trial/REPORT.md)

## Checks at different levels

| Level | What runs | Boundaries |
|---|---|---|
| Translation | A detailed symbolic checker and a separate numeric encoding compare packed words. They agreed on 16,863 comparisons. | Both share the block parser. Conservative matching can reject equivalent restructurings. |
| Negative controls | All 3,648 single-bit flips across 12 T-series images. 1,260 malformed, 51 equivalent, 2,228 caught in public examples, 109 more confirmed in hidden traces. | A constructed distribution of errors. |
| Protocol behavior | Separate peer code observes time, levels, enable masks, serial data and error paths in the programmed engine. | Synchronized digital inputs. No analog timing model. |
| Core RTL | Icarus compares pins, RX and execution state each cycle against test traces. | The protocol suites replay selected cases. Counts overlap software cases. |
| Wrapper | External pin tests exercise reset, malformed images, echo, sticky errors, both directions of pairing, independent completion, faults, abort and re-use. A UART peer sends independent data while TX runs. | The black-box benches do not check internal signals. |
| Formal | Yosys proves 38 one-edge assertions about the core and finds a recovery witness. | Scope is one engine. No universal proof of the loader, timing or protocol compliance. |
| Mapped logic | Yosys and ABC map the full top using IHP CMOS5L cells. Both host and pair benches pass on the resulting functional netlist. | No extracted delays or routing. |

## Protocol regression record

| Suite | Software cases | Core RTL replays | Replay clocks |
|---|---:|---:|---:|
| [UART and SPI](../protocols/serial/results.json) | 5,798 | 1,101 | 601,341 |
| [I2C](../protocols/i2c/results.json) | 1,730 | 62 | 596,544 |
| [JTAG and RGB](../protocols/flex/results.json) | 2,048 | 1,040 | 1,006,736 |
| Total | 9,576 | 2,203 | 2,204,621 |

The [duplex test](../protocols/duplex/README.md) separately checked 100,621 execution clocks at the wrapper. One case starts the transmit and receive frames on the same clock. A transmits 0xA3, while the external peer sends 0x96. B returns raw 0x69. The host reverses the bits to obtain 0x96. The two failure cases check a low stop and missing start. An additional mid-frame abort exercises re-use.

## Repeat the checks

Run from the project root. Use Node 22, Icarus Verilog and VVP. Python 3 exercises the host transport. The EDA test additionally uses Yosys with ABC and support for `chformal -lower`.

```sh
node test/release.js
node protocols/pack.js --check
python3 -B host/test_host.py
node protocols/duplex/test.js
node protocols/serial/test.js --rtl
node protocols/i2c/test.js --rtl
node protocols/flex/test.js --rtl
node test/suite.js --rtl
node test/eda.js
node trial/verify.js
node trial/coverage.js
node demo/smoke.js
```

The [template wrapper test](../test/test.py) uses cocotb 2.1. The local test of its stimulus used a Python edge adapter to drive Icarus through 597 clock cycles. Native cocotb execution and post-route simulation are separate CI jobs. The gate-level workflow uses the PDK selected by the Tiny Tapeout build. A post-route pass must be checked there.

## AI use

Ethan Feldman directed the project. AI coding agents wrote and revised the Verilog, firmware, optimizer, host software, tests and documentation. Separate agents implemented wire specifications and protocol peers. Other agents attempted the timed optimization challenges without access to hidden results through the trial interface. The experiments measure these agents on supplied programs. They cannot establish general human productivity gains. The generated tests and design may share assumptions, so this repository retains the inputs, counterexamples, limits and runnable checks.
