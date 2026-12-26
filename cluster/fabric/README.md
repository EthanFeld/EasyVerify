# Readiness across independent clocks

A service can start if every group has a ready replica. Group A and group B
each have four replicas. They can run at different speeds. Both must agree
on **which batch** they are voting on before the service sees a decision.

[The RTL](forest.sv) implements this with two seven-chip EasyVerify groups,
two clock-crossing mailboxes and one AND at a common consumer. Set
`LOG_GROUPS=2` for four such groups and three joins. The [scale run](large.md)
uses 16 groups and 112 complete wrappers. All local groups use
the same program images and row count. Each group broadcasts its *local*
answer to its leaves. Only the consumer gets the global decision.

Three experiments cover different configurations. The [end-to-end
proof](endtoend) includes real program loading for two three-chip groups
and a consumer on independent clocks. The [FPGA measurement](../../fpga/tang20k/cluster)
uses two seven-chip groups and two additional UART instances sharing one
27 MHz clock. The 16-group experiment is RTL simulation.

## Run the experiment

From the repository root with Node 22, Icarus Verilog, VVP, Yosys and
yosys-abc on PATH, run the following.

```sh
node cluster/fabric/test.js
node cluster/fabric/large.js
node cluster/fabric/endtoend/prove.js
node cluster/fabric/launch.js
node cluster/fabric/path.js
node cluster/fabric/elastic.js
node cluster/fabric/elastic.js --wide
node cluster/fabric/join.js
node cluster/fabric/skew.js
node cluster/fabric/plan.js
```

The [integration suite](test.js) simulates real unmodified chip RTL and
runs Yosys structural checks. Each experiment under `out/fabric/` contains
its program binaries, generated headers and simulation inputs. The other
suites write their own logs and reachability traces under `out/`.

| Experiment | Observation |
|---|---|
| Two groups of four replicas | Four 64-row batches exhaust all 256 inputs of the eight-replica policy. Group clock periods are 6 and 10 ns, with a 10 ns consumer. |
| Four groups of four replicas | 28 wrappers, source periods 6, 10, 14 and 18 ns. Two join levels delivered 32 eight-row batches through stalls and two-bit sequence wraparound. |
| Slow wire | Inserting four extra registers on one upward link gives seven clocks of delay. The 33-clock row misses a required read. Cause 8 blocks the batch. Recompiling for 3–7 clocks yields a 41-clock row. All 256 inputs then pass with seven clocks on every link. |
| Six other failures | Missing readiness, suppressed last-row drive, last-row leaf disagreement, wrong tag, wrong completed count and late peer each prevent output. A late peer that eventually arrives cannot revive the expired batch. |
| Other local programs | XOR and a directional implication run in two three-chip groups. Both feed the same AND join. |

The clock periods are simulation stimuli. No clock speed, placement,
metastability tolerance or board capacity is established by these runs.

## How the hardware checks the program

1. [Generate](profile.js) reopens each little-endian binary and calls the
   [independent checker](../proof.js). It emits the exact words for the
   ROM loader and comparators for each role's drive interval and read
   ticks. The normal build rejects link settings outside the checked range.
2. [An island](island.sv) loads one word stream per height through the public
   chip ports, in parallel. After boot, each handshake accepts one bit per
   leaf. The controller buffers one row while the wrappers store the burst.
3. [The supervisor](launch.md) waits for all nodes to arm, broadcasts RUN
   and checks the registered echoes and status through the final HALT.
   Within an island all local launches must be simultaneous.
4. Every tick, the island compares all four output enables on every chip
   to the approved schedule. [Each direction](path.md) carries a drive
   flag and row tag in parallel with the bit. On every required read the
   receiver checks the matching delayed flag and row. A violation gates
   new drives and latches a trip. Already pipelined data can still arrive.
   The whole failed batch is discarded.
5. On success the controller reads every chip's completion count and then
   every leaf RX byte for every row. All leaves must agree on zero or one.
   Only then can the complete vector enter the [mailbox](elastic.md).
6. [Pairwise joins](join.md) compare tags and AND corresponding rows.
   A root transfer takes all contributing mailboxes on one edge. The
   [arrival timer](skew.md) optionally bounds the gap from first to last
   visible mailbox. Waiting for a ready consumer after all inputs arrive
   does not spend the timer budget.

### Connecting the RTL

Run `node cluster/fabric/profile.js` to create a two-level OR example with
eight rows under `out/fabric/example`. Use that directory as the Verilog
include path for `schedule.vh` and `dimensions.vh`. Compile the two sources
under [src](../../src) and the seven modules `path.sv`, `launch.sv`,
`island.sv`, `elastic.sv`, `join.sv`, `skew.sv` and `forest.sv`. The top
is `ev_forest`. The tests generate one configuration per build directory.

| Interface | Contract |
|---|---|
| `clocks[g]`, `resets_n[g]` | Each of the `2^LOG_GROUPS` groups has a local clock and synchronous active-low reset. Coordinate reset across every domain and discard the old stream. |
| `votes`, `in_valid[g]`, `in_ready[g]` | Group g takes its contiguous slice of leaf bits starting at bit `g * LEAVES`. Hold until handshake. All producers must submit the same logical rows in order. Their arrival times can differ. |
| `clk`, `rst_n`, `valid`, `ready`, `data`, `tag` | Consumer domain. Bit zero is the first row. A handshake consumes a whole vector with tag starting at zero and wrapping modulo `2^SEQ`. The hardware assigns tags to accepted batches and cannot detect mislabelled application inputs. |
| `trip[g]`, `cause[4*g+:4]` | Sticky local failure. Codes [1–8](launch.md) cover launch, status and communication. Code 9 flags loading, 10 flags completion count, 11 flags disagreement or nonbinary leaf RX. |
| `fault`, `timeout`, `unavailable` | Consumer-domain fault blocks a bad tag or expired join. Timeout identifies the latter. Unavailable also includes synchronized local trips. A previously committed batch can still drain while the following local batch fails. Reset all domains to restart. |
| `EXTRA`, `SKEW_LIMIT` | Extra synchronous pipeline stages per local direction and maximum separation in consumer edges. Zero extra stages gives three clocks through a wrapper. Zero arrival limit disables the timer. |

These are internal digital routes with separate directions, valid bits
and row tags. The monitor needs access to internal output enables and
cannot infer them from the voltage on a bonded pad. The tapeout sources,
pins and layout are unchanged. A wrong but consistently driven bit can
pass these checks. This design assumes correct clocks, images, local logic,
wiring and physical timing. It does not tolerate arbitrary data corruption.

## What scales

Let each group have height H. Let G be the number of identical groups.
The program checker uses one group description with `8H` local cases and
`2H` link contracts. The rest of the composition uses three facts.

- A mailbox delivers its own accepted vector in order and will not
  acknowledge a rejected sequence. The producer can compute the next
  batch while the preceding result is outstanding.
- A join can consume neither input alone. A delivered pair has equal tags
  and its output is the AND of those vectors. Induction over the
  `log2(G)` levels gives the AND of all the groups for the same batch.
- The root handshake releases every mailbox simultaneously. Failure or
  timeout cannot create a partial transfer. Every clock must keep running
  and every producer and the consumer must make progress for delivery.

The general result is a **conditional composition argument**. The
[six-wrapper proof](endtoend) checks the argument mechanically for a
specific OR program, single-row batches and two-bit tags. Other profiles
still depend on the stated composition assumptions. Hardware grows
with G. A single sink still has to route G bundles and close timing on a
combinational tree of G−1 joins, including the return ready path. At much
larger scale, pipeline the joins and verify the resulting buffers before
using the timing estimate.

### Batch cost and deadlines

For R rows and P execution ticks per row the [planner](plan.js) counts
`18 + R*(P+11)` local cycles after boot excluding input and output stalls.
The fixed cost includes refill, launch, completion, count and send.
Each row adds eight cycles for input and three for readback. Boot costs
28 cycles per word of the longest image. The testbench counts the cycles
independently on every successful batch.

| Four-leaf OR group with P = 33 | Local cycles for 64 decisions | Mailbox handshakes per group |
|---|---:|---:|
| 64 single-row batches | 3,968 | 64 |
| One 64-row batch | 2,834 | 1 |

Batching saves 28.6% of these local cycles and amortizes the tag and round
trip. It requires a wider held bundle and delays the first answer until
the last row passes. Choose a small batch for low first-result latency.

`plan(tree, model, config)` checks the words again. Supply the slowest
local clock period and fixed sink period in positive integer nanoseconds,
plus bounds on extra local waiting edges per input row and extra sink
waiting edges after all data is valid. From coordinated release the first
transfer allows boot and a complete batch. From a previous root handshake
the next transfer allows two local acknowledgement edges and a complete
batch, even if computation overlaps. Both bounds add three sink edges
for presentation and one for consumption. The recommended skew limit
allows the entire longest producer interval in sink cycles plus four
edges. This is conservative because the timer begins only at first visibility.

With matching 10 ns clocks, no stalls and 64 rows, the calculated first
and next bounds are 39,580 and 28,400 ns. These numbers assume the
specified clock periods hold at the chosen physical scale. The example
million-leaf calculation counts 262,144 groups, 1,835,008 wrappers and
262,143 joins symbolically. It gives no evidence that those clock targets
or that much hardware are practical. Total silence before the first
arrival needs an external job deadline. See the [CDC constraints](elastic.md)
before targeting an FPGA.
