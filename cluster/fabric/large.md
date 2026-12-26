# Simulating 112 EasyVerify wrappers

Run `node cluster/fabric/large.js` from the repository root with Node.js 22,
Icarus Verilog and VVP on PATH. This test elaborates the complete
[forest](forest.sv) with 16 groups of seven wrappers. Each group reports
the OR of its four replicas. Fifteen joins in four levels compute whether
all 16 groups have at least one ready replica. Only the consumer gets the
global answer. Each group's leaves receive their own local decision.

The [runner](large.js) instantiates the existing [testbench](forest_tb.sv).
No controller or mailbox is replaced by a model. Each source has its own
clock, with periods from 6 to 66 ns in 4 ns steps. The consumer period is
10 ns, coincident with one group. The internal data path takes five local
clocks from a drive to its use. Each group reloads the same two-level OR
program once on startup.

## What is checked

The runner builds 48 distinct 64-bit input rows. The first 16 each remove
one entire group while every other group is ready. The next 16 give each
group just one ready replica, rotating through all four positions four
times. Other rows include unanimous zero and one, alternating missing
groups and deterministic mixed inputs.

A BigInt reference evaluates each group of four and the global predicate
directly from the input bits. The test checks all 96 local eight-bit
vectors (768 group decisions) and all six consumer vectors (48 decisions,
19 positive). It checks the two-bit tag through wraparound. The testbench
holds the consumer's ready signal low for 2,684 edges after the first
valid result, then resumes intermittent stalls. Every producer must see
backpressure. A stalled result and its tag must remain valid and stable.

| Check | Observed | Limit |
|---|---:|---:|
| Local cycles per batch excluding boot and stalls | 370 | 370 |
| First transfer from reset release including the long stall | 125,215 ns | 127,362 ns |
| Longest subsequent interval | 24,430 ns | 26,734 ns |
| Total consumer edges with valid high and ready low | 2,685 | At least 2,684 |

The [planner](plan.js) allows four extra input edges per row and three
ordinary sink stalls per batch. The first transfer additionally allows
the deliberate long stall. The inter-group arrival deadline is 10,050
consumer edges and stops counting once all groups present a result.

Each run creates an `out/large/run-*` directory containing `votes.hex`,
`local.hex`, `answers.hex`, the firmware, RTL and testbench copies,
`run.log` and `result.json`. In the JSON, `firstBoundNs` includes the extra
stall and `estimate.firstNs` gives the ordinary startup bound.

These are digital simulation results for selected inputs and clock
schedules. They establish neither FPGA capacity nor electrical timing.
The [unbounded formal result](endtoend) applies to a separate six-wrapper
configuration.
