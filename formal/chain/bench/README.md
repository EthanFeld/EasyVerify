# SPI faults at the public pins

[The controller](controller.js) drives the [unmodified chip wrapper](../../../src/tt_um_easyverify.v)
through a [Verilog testbench](pins.sv). Run `node formal/chain/bench/test.js`
from the repository root for the RTL regression or `node ev.js demo` for
the complete [proof and gate replay](../README.md).

The testbench writes one image with CLEAR and PUSH. It then performs 51
RUN commands without further resets or writes. The first exchange sends
`0x96` and receives `0x53`. Each of the next 25 faults is immediately
followed by a successful exchange using the same firmware. Eight successful
transfers exercise the original byte and timing choices. The other 18
recoveries run with minimum clock widths.

## What is checked

The wire monitor decodes the actual rising edges, checks setup, SCLK
widths, the full MISO waveform, terminal status and output enables, and
reads RX twice per transaction. The controller sends `0xB5` and the target
replies with `0x96` on interrupted transfers. After a fault the received
bits must occupy the low bits of RX, with the remaining high bits zero.
Wire position **i** starts at zero for the most significant bit. **D** is
the configured stall limit.

| Interruption | Cases | Starting raw edge | Fault after | Captured bits |
|---|---:|---|---:|---:|
| No first rise | 1 | Select falls | D + 5 clocks | 0 |
| No later rise | 7 | Previous SCLK fall | D + 4 clocks | i |
| No fall | 8 | SCLK rises | D + 4 clocks | i + 1 |
| No deselect | 1 | Final SCLK fall | D + 3 clocks | 8 |
| Early deselect | 8 | Select and SCLK rise together | 4 clocks | i + 1 |

The table includes two synchronization clocks before the input reaches the
core. Fault timing must match exactly. MISO must be released on fault or,
for a missing deselect, three raw clocks after the final falling edge.
When select and SCLK rise together, MOSI remains stable through the high
phase. The target still samples that bit before detecting the select error.
The controller excludes that edge from its valid MISO samples. Case 42
illustrates this distinction with seven RX bits (`0x5A`) and six valid
MISO bits.

## Evidence and controls

Each simulation emits `stimulus.txt`, `trace.csv` and `exchanges.log` in
its own output directory. The trace spans every clock after reset, including
loading and host readback. Test ID zero identifies loading. The CSV stores
all five public data and enable buses. Each fault's `scenario` field names
the corresponding [source proof](../spi), and each recovery cites the
preceding test ID in `recoveryOf`.

The focused regression requires 13 altered recordings to fail at both
the monitor and full-trace comparator under two timing profiles. Examples
include one-clock timing errors, an omitted bit at early deselection, stale RX
on recovery and a driven MISO during a missing deselect. The negative firmware
tests use a single successful exchange as the expected behavior so the
first erroneous RX read identifies the discrepancy.
