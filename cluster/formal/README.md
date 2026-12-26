# Checking the three-chip collective against execution RTL

From the repository root, use Node.js 22 and Yosys on PATH.

```sh
node cluster/formal/prove.js
node cluster/formal/prove.js xor xor6
```

The first command runs all four cases. The second selects just XOR and
its retimed version. See `out/cluster-formal/<case>/` for the
images, specialized core, Yosys script, proof log and a failure waveform
named `late.vcd`. A success requires both checks below.

## What the solver checks

One root and two leaves execute one row. The expected result is
the corresponding Boolean operation on the two TX low bits. It is computed
directly from the inputs, independently of the compiler and cluster checker.
Both TX bytes range over all 256 values. The root's TX input is unconstrained.

| Cases | Slot | Drive | Row | Link delay proved | Wrong RX possible | SAT steps |
|---|---:|---:|---:|---:|---:|---:|
| xor, and, or | 8 | 6 | 17 | 3–5 | 6 | 22 |
| xor6 | 9 | 7 | 19 | 3–6 | 7 | 24 |

All times are clock counts. The repair recompiles XOR with
`{maxDelay:6}`. Independent constants in the harness check the resulting
schedule.

* Each leaf starts one edge before, with, or one edge after the root.
  There is one common clock. Each bidirectional wire can take either value
  when idle. The link model includes two sampling registers, as in the
  wrapper. A registered drive at edge `t` reaches the receiver's instruction
  three to five edges later, or up to six for the repair. Each direction
  independently picks any allowed delay on every edge.
* On every edge after reset, check no simultaneous drivers, the exact drive
  windows, the driven data, an in-range running PC, no fault and precise
  running, retirement and completion timing. A sticky failure bit retains
  all earlier violations. At the last SAT step even the latest leaf must have
  halted. The final check requires that edge to be reached, no prior or
  current failure and both complete RX bytes equal to the zero-extended
  expected bit.
* The negative control forces just the left upward path one clock beyond
  the budget. It requires a witness where at least one leaf **receives the
  wrong result**. For example, if the left leaf starts one edge late, the
  original root's read at tick 6 can observe an idle wire before the first drive.
  Yosys prints `model found: FAIL!` for this deliberately false assertion.
  The `-falsify` option makes a missing witness a test failure.

## Scope and cost

The harness sets instruction RAM in a generated copy of
[`ev_core.v`](../../src/ev_core.v) to the exact words from
[`compile(1, op)`](../program.js) and disables writes. Only the initial
memory contents and a parameter selecting the image are added to the core.
The running PC check rules out execution of zero-filled padding. Removing
the loading phase lets Yosys fold the program RAM into constants before
unrolling. The full [wrapper simulation](../rtl.js) separately exercises
the loader and burst interface.

This bounded, two-state SAT check covers the three-node case only. Larger
trees use composition. Global clock drift, analog line settling, pad
electrical limits, metastability and host interruptions fall outside this
model.
