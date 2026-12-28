# Proving one SPI target transaction

This stage checks the source program against a wire contract. It never invokes the compiler or its simulator. Its only connection to the [translation proof](../../translation) is the independent source grammar and the same synchronized single-lane execution boundary.

Run `node formal/chain/spi/test.js` at the repository root with Node.js 22 and Z3. The script prints a directory under `out/spi-contract/`. For the default contract, replay `z3 -smt2 normal/spi.smt2` in that directory. Each of 26 cases should print SAT, SAT, UNSAT. Each of 14 rejected sources has a separate solver replay and model. Invalid contract settings fail before any query.

## The external rule

This is a dedicated, active-low-select, mode 0, MSB-first, eight-bit target. P1 is SCLK, P2 is select and P3 is MOSI. Only P0, MISO, may be driven. Both incoming and outgoing bytes are arbitrary and independent. The default example covers 65,536 ordered byte pairs. Durations are integer counts of the target's execution clock. Tick zero issues the first instruction after a clean launch. All inputs below are **already synchronized**. Output observations are the registered values just after a tick.

- Select starts high for 8 to 65,536 clocks with SCLK low, then falls.
- Eight low/high clock pairs follow. Every half-period independently lasts 12 to 32 clocks. The controller supplies the corresponding MOSI bit throughout each pair.
- Select stays low for 6 to 32 more clocks after the final falling edge, then rises and remains high. SCLK stays low from that last falling edge.
- The target first drives MISO three clocks after selection. Each later bit takes effect two clocks after the preceding falling edge. This provides setup before every rising edge and holds through the high phase. The target releases MISO one clock after the last falling edge, even if select remains low.
- Exactly one sample per bit occurs during its high phase. The completed RX byte equals MOSI in wire order. Normal HALT occurs one tick after deselection.

These exact output latencies are specific to this profile. SPI mode 0 alone would allow other timings. Clock frequency labels a sampled schedule. This proof does not model pad delays, metastability, a shared bus or the physical clock crossing.

The source checker accepts a minimum idle of two clocks, half-periods of at least five clocks and a tail of at least three clocks. These bounds keep each WAIT in the preceding interval when issued, including at the shortest permitted width. A last-clock hit succeeds. The full pin experiment requires additional margin.

## Stalled controller

For each valid prefix in the table, the controller stops toggling SCLK and holds select low indefinitely. MOSI stays at the current bit during a stalled bit. The target must stop with a fault, keep the previously received prefix in RX and release its outputs. The contract's stall limit D is 256 by default. A wait that starts at t expires at t + D − 1, including its first clock. If the final select edge never arrives, MISO must already have been released.

| Missing transition | Cases | Required fault clock |
| --- | ---: | --- |
| First rising edge | 1 | selection + 4 + D − 1 |
| Later rising edge | 7 | preceding falling edge + 3 + D − 1 |
| Falling edge | 8 | preceding rising edge + 3 + D − 1 |
| Deselection | 1 | last falling edge + 2 + D − 1 |

## Early deselection

Eight more cases raise select and SCLK together. The controller holds both high and keeps MOSI stable on the interrupted bit. For a synchronized rising edge at clock r, the target samples that bit at r + 1 and faults with MISO released at r + 2. The release is delayed because firmware samples first and then checks select. The extra two clocks in the public pin replay come from the input synchronizer.

The cases are numbered `early-deselect-0` through `early-deselect-7` in wire order. RX retains the right-aligned prefix including the interrupted bit. For example, interrupting `0x96` on the third rise leaves `0x04` in RX. This is a fault even if the eighth bit has already been captured. This guarantee covers the defined coincident edges only. A select pulse between edges or an independent MOSI change would need its own input model.

The regression changes the one-clock select check after each sample to a two-clock check, one bit at a time. Each of those eight programs still passes the normal transfer and all 17 stalls. Only its corresponding early deselection delays release by one clock. For example, run `z3 -smt2 late-deselect-2/spi-counterexample.smt2` to inspect the third-bit failure.

A fresh launch starts at the entry state, so the same argument applies again after a clean restart. This source stage makes no assertion about the external restart command or latency. The port, core and pin tests address other parts of the chain.

## Why the proof covers every allowed schedule

[The checker](index.js) describes the external transaction as intervals whose starts are sums of independent symbolic widths. It derives a reference waveform directly from those intervals and the target's TX byte. A separate source interpreter proposes, from minimum widths, which interval each instruction starts in. For each WAIT the interval containing its first matching pin level determines the proposed hit or timeout. The proposal has **no authority to restrict the controller**. The solver must show that every instruction starts in its proposed interval and that every WAIT outcome is valid under every allowed width combination. An uncovered schedule rejects the program conservatively.

For each scenario two satisfiable queries exhibit the minimum and maximum widths with contrasting bytes. The third query asks whether the proposed schedule could fail, the sampled bit windows or byte could differ, the terminal status or time could be wrong, or any pad could differ at an arbitrary nonnegative tick. A mismatch on a disabled value bit is irrelevant. Any enable on P1 through P3 is an error. UNSAT discharges the combined obligation. This avoids unrolling the long idle and stall intervals.

The checker supports the independent assembly reader's STEP operations, HALT, and waits and branches on the clock and select pins. A path that exceeds 4,096 instructions, a data-dependent branch or a timing window that defeats the proposed interval partition is rejected. For a schedule rejection the model demonstrates the failed partition and only a direct replay can establish an actual protocol failure. The parser, proof generator, wire assumptions and Z3 remain trusted.
