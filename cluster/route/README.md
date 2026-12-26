# Routing decisions back to different clients

Four sensors share one serial wire. Any subset can ask for it. Exactly
one should transmit when someone asks. A continuously requesting sensor
needs a bound on its wait, even if its neighbors change their requests
every slot.

**The arbitration and the UART are firmware.** The same four chip
instructions that [combine readiness votes](..) can also send different
results to different leaves. Each sender decides locally whether to drive.
[On the Tang Nano 20K](../../fpga/tang20k/grant) all 256 host requests
passed, including 64 in which a single-sample read showed multiple winners.
[Explore all 256 replies offline](../../demo/grants).

| Question | Experiment |
|---|---|
| Can an idle sensor give up its slot? | [The weighted RTL test](rtl.md) filled 120 of 128 slots. Restricting each slot to its preferred owner would have filled 64 on those inputs. |
| Can a sensor starve? | [Temporal induction](formal) gives a tight bound of 64 accepted slots under rotating priority for 64 clients. |
| Can the host leave during arbitration? | [Eight wrappers](bus) arbitrate and transmit up to 64 UART frames on one launch. Four leaves run two engines each. |
| What if the grant is corrupted? | [A 22-word transmitter](bus/noise.md) tolerates one wrong sample per leaf at the final hop. The original 16-word version has a reproducible collision. |
| Can clients receive other distinct answers? | Four exclusive prefix scans use the same return wires. The [full RTL sweep](rtl.md) checks 46,896 leaf bytes across grants and scans. |

## Run from the repository root

Use Node 22. The first group needs no other software. The second needs
Icarus Verilog and VVP. The third needs Yosys.

```sh
node cluster/route/test.js
node cluster/route/calendar.js build sensors
node cluster/route/calendar.js check sensors
node cluster/route/calendar.js build million
node cluster/route/calendar.js build prefix
node fpga/tang20k/grant/check.js

node cluster/route/rtl.js --full
node cluster/route/bus/test.js
node cluster/route/bus/noise.js
node fpga/tang20k/grant/sim.js --reference

node cluster/route/formal/prove.js
node cluster/route/prove-calendar.js
node cluster/route/bus/prove.js
```

The build emits assembly, listings, little-endian images and a report
in `out/route/<example>/`. A grant build also emits a small external
priority controller and reservations. The check command reopens the
binaries, verifies all local behaviors and wires, checks the supplied
reservations against the requested policy and compares the regenerated
controller text. It ignores the report. All examples use the
[unchanged ASIC](../../src).

## Why only one client wins

Number clients from zero in left-to-right order. The [compiler](program.js)
loads one image per height. A leaf sends TX bit zero upward on P0, releases
the wire and records the returning permission in RX. An interior node reads
whether either child has a request on P1 and P2. It reports their OR to
its parent. Each interior node also reads a preference bit from P3.

At the root, permission is implicit. An enabled node passes permission to
the preferred child if that child has any work. Otherwise it tries the
other child. If neither asks, both are denied. A denied node denies both
children, including those that have requests. This rule admits exactly one
requesting descendant of a permitted nonempty subtree, by induction on
height. The argument works for any set of local preference bits. **Broken
priorities can preserve exclusive access while silently losing fairness.**

For priority p, a height h node reads bit h-1 of p. The root first
minimizes the most significant bit of `client XOR p`, then the next
level minimizes the next bit and so on. The result minimizes unsigned
`client XOR p` among all requesters. A client i that asks at p=i always
wins. Cycling p through 0 to N-1 gives every persistent requester a turn
within N slots. Slots count when accepted, even on an empty round. Host
stalls, time between loads and resetting the phase counter affect elapsed
time. A row is a fresh offer. The basic sensor workload expires an
unselected sample at the row boundary.

## Give different clients different deadlines

The [calendar compiler](calendar.js) accepts contiguous classes described by
a client count and a power-of-two maximum interval in slots. Counts need
not be powers of two. Class zero starts at client zero. Leave unused leaves
silent. Reservations that need more than one whole link or more than the
available leaves are rejected.

```js
const {build, replay} = require('./cluster/route/calendar');
const needs = [{count:1,every:2}, {count:1,every:4}, {count:2,every:8}];
build('out/my-sensors', 2, 'grant', needs);
const verified = replay('out/my-sensors', 2, 'grant', needs);
console.log(verified.phase, verified.calendar.blocks);
```

This compiles to priorities **0 1 0 2 0 1 0 3**. When sensor 0 is quiet,
a different sensor can use its slot. Under full contention the four
observed shares were 32, 16, 8 and 8 in 64 consecutive RTL rows.
Their worst waits including service were 2, 4, 8 and 8 slots.

The allocator splits a class count into powers of two. A block of C
clients with interval E takes every S=E/C slots starting at an offset O.
It assigns each turn to the next member of the block. Client j within
the block has priority exactly at rows congruent to O+jS modulo E for
its reservation. Additional opportunities can arise from unused slots.
The allocator assigns nonoverlapping low-bit patterns to blocks. The
checker sorts their bit-reversed intervals, rejects overlap and verifies
every required client and interval. Free rows fall back to cyclic priority.

[The calendar SAT check](prove-calendar.js) starts from any 32-bit row
and any covered client. It constructs the distance to that client's
reservation and checks the actual generated decoder there. The distance
must be below the requested interval. Separate checks cover reset, hold,
advance and rollover of the controller. A missing client and advancing
on a stall each produce a counterexample. The controller must get one
advance per accepted row at the scheduled edge. There is no wall-clock
service guarantee if scheduling stops.

## Checking a large template

For H levels, the [checker](proof.js) shares the original
[restricted binary decoder and wire checks](../proof.js). It verifies
all combinations of left request, right request, local preference and
permission, including combinations that normal traffic would never
supply. Drive intervals and the period must match on every path.

| Grant template | Four clients | 64 clients | 1,048,576 clients |
|---|---:|---:|---:|
| Wrappers represented | 7 | 127 | 2,097,151 |
| Distinct images | 3 | 7 | 21 |
| Local input cases | 28 | 92 | 316 |
| Link contracts, both directions checked | 4 | 12 | 40 |
| Ticks per arbitration row | 33 | 97 | 321 |
| Latest safe priority change relative to root start, ticks | -1 | -5 | -19 |

Under the default budget, grants take 4 words at a leaf, 59 at a relay
and 32 at the root. The table counts bare arbitration. Slots in the
UART example are stretched to 334 ticks. Four leaf cases, 16 per relay
height and eight at the root give 16H-4 cases. A common controller
must change P3 early enough to reach even the earliest relay. At height
h, a read at tick t can see the controller from
`t-(H-h)*skew-maxDelay` to `t+(H-h)*skew-minDelay` inclusive, measured
from the root start. Every such interval must fit in the corresponding
phase slot with the requested margins. A one-tick-late update produced
a [wrong winner on real RTL](rtl.md).

The million-client example specifies four service classes using five
reservation blocks with a 2,097,152-row period. The **tree contract**
work grows with H. Calendar cost depends separately on the number of
blocks. The controller SAT check covers all start rows and clients for
this instance. This is a proof over a repeated description. Physical
fanout, deployment checks, wiring, clock closure and storage grow with
the implementation. Only 64 rows fit in one hardware burst. Large
service bounds assume continued phase across reloads.

## Use the return wires for a scan

An exclusive scan gives client i the fold of inputs strictly before i.
For example, in client order, inputs 1, 1, 0, 1 give XOR prefixes
0, 1, 0, 0. With OR the result is 0, 1, 1, 1. A requester that sees
an OR prefix of zero is the first active client. It can use this as
a fixed-priority alternative with no phase source.

Call `compile(depth,op)` from [program.js](program.js) with `prefix`
(XOR), `prefix-or`, `prefix-and` or `prefix-xnor`. Each node combines
the children on the upward pass. On the return it gives the incoming
prefix to the left child, and combines that prefix with the whole left
summary for the right child. The root starts with the identity, zero for
XOR and OR and one for AND and XNOR. The checker verifies associativity
and identity on all bits and the correct outputs for every local case.
This requires 8H cases, using no P3 inputs.
