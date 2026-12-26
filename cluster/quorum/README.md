# The last vote

**Can a single replica stop 2,199,023,255,552 permissions?** In the first
trial, shard 1,099,511,627,775 changes its votes from `011` to `010`. At
the other end of the tree, shard 0 still votes `011`. Its grants change
from `011` to `000`. The same veto reaches every shard.

Open the [offline experiment](../../demo/quorum/index.html) in a browser.
Move the depth slider, remove one vote, then flip an instruction bit. The
page runs the compiler, the binary checker and a compressed replay locally.

## What ran

| Experiment | Scale | Observation |
|---|---:|---|
| [Binary proof](proof.js) | 1,099,511,627,776 shards, 5,497,558,138,879 logical nodes | All 42 firmware images passed. 336 local cases and 83 link contracts cover arbitrary votes under the assumptions below. |
| [Compressed replay](trial.js) | Same tree, 64 distinct input vectors | 32 paired trials at different addresses. Each lost vote cancelled every grant. At most 197 distinct shard or tree subproblems per row. |
| [Software replay with individual state](large.json) | 83,886,079 nodes, 64 rounds | All 3,221,225,472 replica results matched an independent policy in 39.89 s. 32 approvals, 32 vetoes and 1,073,741,824 grants. |
| [Connected RTL](rtl.js) | 9 and 19 unmodified Tiny Tapeout wrappers | All 64 and 4,096 respective vote patterns. Six timing profiles for the smaller tree. 51,456 RX bytes checked. A corrupted return wire failed at row 0. |
| [Individual RTL images](rtl-roles.js) | All 42 images for the trillion-shard tree | Two passes over 336 cases through the public ports checked 553,728 execution clocks. One pass used legal neighbor pulses, the other isolated each sample with a one-clock probe. |
| [Yosys SAT](formal) | Arbitrary binary height for the message rules | Proved the shard, merge and root obligations, quorum intersection and veto propagation. A one-bit root mutation violates the global property. |

Only the software replay allocates state for tens of millions of nodes.
The two RTL tests use Icarus Verilog. The experiment changes no chip
source and needs no FPGA.

## Protocol and guarantee

A batch needs two willing replicas in every shard. Each replica supplies
one fresh TX bit per row. Each shard coordinator reads three votes, sends
one quorum bit upward, waits for a reply and drives **three separate
permissions**. Binary relays compute AND on the way up and copy the
decision on the way down. Each replica records its permission in RX.

| Votes in a shard | When every shard qualifies | When any shard fails |
|---|---|---|
| 011, 101, 110 | Same pair as the votes | 000 |
| 111 | 011 | 000 |
| 000, 001, 010, 100 | Global success impossible | 000 |

Bit 0 is the rightmost bit. The two lowest ready indices win. Any two
successful rounds must share at least one authorized replica **in each
shard**, even if their votes differ. One reported negative per shard is
tolerated. A second negative in any shard suppresses all permissions.
Permissions alone say nothing about durable writes or subsequent execution.
The protocol provides no consensus under crashes, partitions or message loss.

The negative control flips **bit 28 of root word 17**, preserving its
clock schedule. On any successful row this authorizes the left half only.
The [solver proof](formal) establishes the effect for all eligible inputs.
At full size the error removes exactly 1,099,511,627,776 grants. The binary
checker rejects the changed word before deployment.

## Why the check stays small

Let `N = 2^d` be the number of shards. There are `3N` replicas, `N`
coordinators and `N - 1` binary nodes. The [compiler](program.js)
emits one image per height. Separate chips share code and a proof but
retain independent inputs, storage and wires.

1. The [decoder](../proof.js) follows forward branches in the actual
   32-bit images. It checks the order of pin reads, output enables,
   pulse timing, RX sampling, release before HALT and common row length.
   The parent reply varies independently of the votes in every non-root
   case. A node must report its vote before reading that reply.
2. Check four replica inputs, sixteen coordinator inputs, eight per relay
   height and four at the root. The total is `8d + 16`. Check every child
   position in both directions, including the third replica, for `2d + 3`
   link contracts. Every added binary level doubles capacity and adds
   eight local cases and two link contracts.
3. A subtree reports success exactly when every enclosed shard qualifies.
   This holds for one shard, and merging two disjoint subtrees preserves
   it by conjunction. A denial reaches both children. A legitimate grant
   implies both children qualified. The root closes the argument for any
   observed replica. An [independent cycle interpreter](../../lib/sim.js)
   supplies matching message functions for the SAT proof.

At depth 40, a 64-row batch admits **211,106,232,532,992 independent vote
bits**. The proof covers every assignment by composition. It never
enumerates the global input space. The [compressed trial](trial.js)
separately evaluates 64 selected assignments. It uses a two-bit stripe
of the shard address to distribute the healthy masks, keeps one special
path distinct, and reuses matching subtrees. Its compression depends on
the chosen inputs. The proof allows arbitrary inputs.

The [materialized run](replay.js) instead gives each node an input,
upward message and return slot. A cycle interpreter executes the local
firmware to form lookup tables. Every row passes through every instance
in both directions. A separate direct oracle checks every RX and tracks
prior grant pairs for intersection. At depth 24 the typed arrays used
335,544,317 bytes. This run performs 5,368,709,056 node-rounds of functional
simulation, with timing checked separately. The saved run took 39.89 s.
A second run alongside the RTL tests took 62.16 s and reproduced every
count. Both times include compilation, table extraction and scoring.

## Measured comparison

[Raw samples](results.json) from Node.js 22.14.0 on Windows x64.
[Both modes](bench.js) check the same compiled words and compare the
resulting level contracts for equality. Expanded mode repeats the same
verification for every instance and wire. Shared mode checks each distinct
height and child position once. Times are medians of five warmed batches
of at least 40 ms each, divided by the checks in the batch. They exclude
compilation, file access, replay, SAT and process startup.

| Shards | Shared cases | Shared ms | Expanded cases | Expanded ms |
|---:|---:|---:|---:|---:|
| 8 | 40 | 0.0577 | 276 | 0.2145 |
| 512 | 88 | 0.0865 | 18,420 | 14.4883 |
| 4,096 | 112 | 0.0994 | 147,444 | 118.9664 |
| 8,192 | 120 | 0.1101 | 294,900 | 255.8712 |
| 1,048,576 | 176 | 0.1649 | 37,748,724 | Unrun |
| 1,073,741,824 | 256 | 0.2371 | 38,654,705,652 | Unrun |
| 1,099,511,627,776 | 336 | 0.3056 | 39,582,418,599,924 | Unrun |

At 8,192 shards, sharing reduced measured check time by **about 2,324×**
relative to repeating checks in this implementation. Expanded counts
follow `36N - 12`. No timing is extrapolated to larger expanded runs.
The speedup depends on repeated subtrees and bounded local programs.
Other tools can use this structure too.

For a different baseline, [one flat Z3 model](formal) connected all
instances with distinct wires and checked all outputs jointly for one
symbolic row. It proved 512 shards in 3.14 s of solver process time.
At 4,096 shards it reached a 10 s cutoff, leaving that query undecided.
Solver encoding, timing scope and startup differ from the table above.

## Assumptions and timing

Use an unpaired four-pin lane per node. P0 faces the parent. P1 and P2
face the two children, with P3 used by the coordinator for its third
replica. Each wire is point to point. Load the prescribed image for the
height, the correct data and 64 rows on every node. No host intervention
occurs during execution. The longest image occupies 53 of 64 instructions.

The model requires a shared clock, at most one tick of fixed launch skew
per edge, a total digital read delay of 3–5 clocks and reliable delivery.
The checker finds at least one spare sampling clock and two released ticks
at direction changes, including row wrap. Each node runs for 824 clocks
per row at depth 40. The first launch to last completion bound for 64 rows
is 52,818 clocks, including worst-case accumulated launch skew. Setup and
readback are excluded. A common clock, power, loading and wiring at this
scale are hypothetical. The proof establishes no physical deployment,
clock distribution or tolerance of a dead node.

## Reproduce from the repository root

With Node.js 22, the first command writes assembly, listings, hex, binary
images and a report under `out/quorum/40`. The second loads the binaries
and recomputes the result without reading the report.

```sh
node cluster/quorum/run.js build 40
node cluster/quorum/run.js check 40
node cluster/quorum/test.js
node cluster/quorum/bench.js
node cluster/quorum/replay.js 24 --check
node demo/quorum/build.js --check
```

The tests exercise every depth from 1 to 40, damaged binaries, timing
limits and an independent enumeration of small input stripes. The large
replay compares all deterministic counts with [large.json](large.json).
With Icarus Verilog, Yosys and Z3 on PATH, run the separate hardware
and solver checks.

```sh
node cluster/quorum/rtl-roles.js
node cluster/quorum/rtl.js --full
node cluster/quorum/formal/prove.js
node cluster/quorum/formal/flat.js
```
