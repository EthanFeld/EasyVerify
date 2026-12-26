# A second author writes the firmware

Can someone given the interface and timing requirements alone make new
programs work on the frozen chip? We assigned one AI agent to write
[contracts](spec.js) and the [pin judge](oracle.js), then another to
implement [firmware](solutions.js) without reading the judge or the
[held-out inputs](vectors.js). Both used the same workspace. This was
instruction-based separation. It was not a third-party competition or
a double-blind study.

**30 of 30 operations passed the first time the judge ran.** The
[first submission](first.json) and [final replay](results.json) are
byte-identical. Each operation has one public example and three held-out
cases. The author could self-test, including exhausting byte values.
The held-out part is the evaluator and its specific test cases, including
peer timing. Review [method and limitations](METHOD.md) before comparing
counts with another project.

| Observation | Result |
|---|---:|
| Nominal executions | 120 / 120 |
| Held-out subset | 90 / 90 |
| Execution ticks across nominal runs | 157,868 |
| Expanded images over 64 words | 20 / 120 |
| Largest packed image | 30 words |
| Mutated images rejected by both translation and pin checks | 30 / 30 |
| Missing peers faulting without driving | 4 / 4 |

The original [12-operation draw](..) and this exercise are separate
experiments. Some new operations share a transport. A display nibble,
an infrared envelope or part of an ADC read counts as one scoped task.
Host-side framing and compilation for a particular transmit byte are
allowed. For receive tasks the generator sees no peer byte.

## Try it

[Open the hardware replay](../../demo/blind). The first 22 damaged
programs changed a drive interval. For the remaining eight, the driven
pins look the same and the received byte changes. A logic analyzer
watching just the outputs would miss those eight defects.

```sh
node challenge/blind/run.js --replay-first
node challenge/blind/run.js
node fpga/tang20k/blind/check.js
```

Use Node 22 with Icarus Verilog and vvp for the first two commands.
The last one rechecks the [actual FPGA trace](../../fpga/tang20k/blind)
without a simulator. The task harness checks the original implementation
fingerprints and assembles firmware anew on every run. Its optional
`--routed` mode uses the routed Tiny Tapeout netlist and IHP cell models.
