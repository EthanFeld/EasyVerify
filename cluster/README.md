# Can every node agree before a deadline?

**[How far does one tick travel?](market/scale)** One edit changes a
dozen later trades in a 192-chip RTL simulation. Trace a single bot's
firmware, then check the same auction protocol up to 65,536 traders.

**[What can go wrong at a 24-chip exchange?](market)** Eight trading
bots communicate over a pair of price-priority trees. Follow a fill
back to the winner, test the timing margin and replay the worst
inventory loss for the market maker.

**[Can one vote stop a trillion shards?](quorum)** The quorum experiment
requires two ready replicas per shard and returns individual permissions.
The full-scale proof, software replay and connected RTL tests have
separate size limits. The original readiness experiment follows below.

**[When only one node may transmit](route)** the return path can carry
different permissions to each child. This second compiler supports
fair and weighted arbitration, exclusive prefix scans and a
[measured four-sender UART](../fpga/tang20k/grant). The broadcast
protocol and counts below apply to the original readiness problem.

Suppose a service has four replicas in each group. It can start a job only if
**every group has at least one ready replica**. Each replica contributes a
fresh bit on each round. The result must reach every replica, including the
ones that voted zero.

[The compiler](program.js) turns this policy into programs for a perfect binary
tree of ordinary EasyVerify chips. Two levels of OR answer the local question.
Every higher level computes AND. The root broadcasts its decision back down the
same wires. For eight leaves the decision is
`(a | b | c | d) & (e | f | g | h)`. An input of zero is a reported vote.
A silent or failed chip violates the communication assumptions.

**The scaling result is a conditional proof about a regular design.** At
1,048,576 leaves the checker examines 21 role images, 160 input cases and
40 parent-child link contracts, each checked in both directions. The largest
single readiness tree simulated here contains 15 chips. A [second design](fabric)
connects up to 112 simulated wrappers in 16 independently clocked groups.
Both use the [original chip sources](../src) without ISA or layout changes.

## Run it

From the repository root with Node.js 22, run the following.

```sh
node cluster/run.js build ready 20 default 64
node cluster/run.js check ready 20 default 64
node cluster/run.js build ready 20 guarded 64
node cluster/run.js build lut-b88 3 default 1
node cluster/test.js
node cluster/bench.js
```

The build writes a source, listing, hex and little-endian binary per height
plus a report under `out/cluster/<operation>-<depth>-<policy>-<rows>/`.
The separate check command reads the binaries and recomputes the theorem
for the requested operation and timing assumptions. It ignores the report.
The proof accepts a strict subset of programs. Only use it for this profile.

| Input | Meaning |
|---|---|
| Operation | `ready` requires at least two groups. `and`, `or` and `xor` apply one function throughout the tree. |
| Custom operation | `lut-` followed by one lowercase hex digit per non-leaf level, starting next to the leaves. Bit `2*left + right` of the digit gives the result. |
| Depth H | 1 through 32. A schedule with more than 512 clocks before HALT is rejected by this compiler. |
| Timing policy | `default` allows 3–5 clocks of link delay. `long` allows 3–6. `guarded` adds a spare sample tick on both sides of the default window. Adjacent launches can differ by one clock. |
| Rows | 1 through 64 independent rounds in one autonomous burst. |

For example, `lut-b88` checks four dependencies. Each pair reports success
if the left requester is idle or its right partner is available. Both higher
levels require every dependency to hold. Swapping left and right gives a
different specification. `lut-ee8` is equivalent to `ready` at depth three.

## What the checker establishes

For every assignment of TX bytes, every permitted integer launch offset and
every allowed choice of link delay at each read, a successful check implies
the following in the [digital instruction model](../DESIGN.md).

1. Every receiver reads a valid driven bit from the intended row. The two
   ends of a wire never drive together, including across row boundaries.
2. Every leaf commits the same RX byte, zero or one, equal to the specified
   tree expression for that row. All other RX bits are zero.
3. Every node reaches HALT after the same number of local clocks per row.
   The checker also bounds the time from the first execution edge anywhere
   to completion of the last chip, excluding host setup and readback.

The deployment assumptions matter. Use one unpaired A lane per chip. Each
parent's P1 and P2 connect to the respective left and right child's P0.
Every reference to a child means a separate chip and point-to-point wire.
No third driver is present. P3 is unused. All nodes at height `h` have the
same image, starting with `h0.bin` at the leaves. Load through the
[host interface](../rtl/README.md), arm equal burst lengths, supply each
leaf's bit in TX bit 0, and issue RUN. The clock frequency is common, the
launch offsets are fixed for the batch and RUN, reset and abort do not
interrupt execution. The model assumes successful loading, correct burst
chaining and no lost or corrupted messages. Physical wiring, clock drift,
metastability, host distribution and deployment identity require separate
validation. Inspecting every chip in a deployment still costs linear work.

## Why proving one copy per height works

[The checker](proof.js) decodes the supplied machine words without using
the generator or cycle simulator. Each STEP contributes one interval,
irrespective of its duration. Every branch goes forward. The checker rejects
WAIT, repeats, rotation, unsupported pin accesses and paths with different
timing. It tracks the drives held through BRANCH and HALT. Every path must
release its pads before HALT because a chained invocation retains the latches.

| Role | Local cases | What each case proves |
|---|---:|---|
| Leaf | 4 | Each TX low bit and independent return bit. Only the low bit can affect the drive. Exactly one sample populates RX. |
| Relay | 8 | Both child bits and an arbitrary return bit. Send the specified function upward before reading the return, then copy it to both children. |
| Root | 4 | Both child bits. Drive the function onto both return wires. |

**Link rule.** A drive issued at edge zero first reaches a branch at edge
three through the wrapper's two input registers. Let the receiver read at
local clock `r`, let `s` bound the adjacent launch difference and let
`[m,M]` bound total link delay. For a drive interval `[a,b)`, every possible
source sample lies inside it exactly when both inequalities hold.

```text
a <= r - s - M
r + s - m < b
```

The checker also compares pad release against the opposite driver's start in
both the current and next row. It requires at least one fully released tick
after skew. The requested margin tightens the sampling and direction rules.
All intervals are derived from the actual images.

**Composition.** The leaf sends its own bit. If two subtrees send their
specified results, the link rule delivers them to their parent and its local
table establishes the next result. This induction reaches the root. The
broadcast then runs by induction in the reverse direction. Separate wire
ownership and the order of reads rule out a circular dependency. Balanced
timing, released pins and fresh TX and RX state at each chained HALT repeat
the argument for every row. This is an argument over the checked finite
contracts. The JavaScript checker and the composition argument remain
trusted parts of the method.

**Deadline.** With default timing each slot has eight clocks. A child drives
for six. Its parent reads the two inputs at offsets six and seven. The root
starts its broadcast at `8H`. Each leaf samples at `16H-1` and halts at
`16H`. Local row period is `16H+1`. The longest path between any pair
of chips has `2H` links, so the batch bound is `rows * period + 2H * s`.
At depth 20 and 64 rounds, this is 20,584 clocks. One spare tick at each
sampling boundary raises the bound to 23,336 clocks. The fastest schedule
has zero spare sample ticks at the extremes of its declared model.

## What changes with scale

The default leaf, relay and root occupy 4, 40 and 16 of 64 words respectively.
The number of local cases is `4 + 8*(H-1) + 4 = 8H`. The proof has
`2H` link contracts. The compiler and checker use one copy of each role
per height. Neither needs to allocate a global vector of leaf bits.

| Leaves | Chips represented | Local cases | Reused by height, ms | Per chip, ms |
|---:|---:|---:|---:|---:|
| 8 | 15 | 24 | 0.0679 | 0.1880 |
| 64 | 127 | 48 | 0.1044 | 1.3805 |
| 512 | 1,023 | 72 | 0.1534 | 11.4643 |
| 4,096 | 8,191 | 96 | 0.2083 | 92.0901 |
| 65,536 | 131,071 | 128 | 0.2749 | — |
| 1,048,576 | 2,097,151 | 160 | 0.3439 | — |

[Three recorded runs](benchmark.json) of [the benchmark](bench.js) used
Node 22.14 on Windows x64. Each cell is the median of three runs, each
taking the median per-call time of five warmed batches of at least 25 ms.
Host load affects timings. The baseline repeats the same local and link
checks for every occurrence in the same regular tree. At 4,096 leaves it
checks 49,140 local cases. Reuse reduced measured checking time by about
442× there. This comparison isolates repeated work. It excludes compilation,
file I/O, SAT, loading and execution. It makes no speed claim against a
general-purpose model checker. Dashes indicate unmeasured cases.

**Incremental edits.** A verifier session privately caches one local
summary per height keyed by exact validated words, role and truth table.
Changing one relay function in the depth-20 tree required eight new cases
and reused 152. Every call checks all wires, assumptions and deadlines again.

```js
const {compile} = require('./cluster/program');
const verify = require('./cluster/proof').session();
const first = verify(compile(20,'ready'), {}, 64, {deadline:20584});
const edited = verify(compile(20,'lut-e6'+'8'.repeat(18)));
console.log(first.evaluatedCases, edited.evaluatedCases, edited.reusedCases);
```

## Independent checks

```sh
node cluster/rtl.js
node cluster/formal/prove.js
```

* [Icarus simulation](cluster_tb.sv) connects 3, 7 and 15 complete wrappers
  on resolved wires, using only public host ports. Across 60 timing and program
  scenarios it checked 1,842 rows and 13,476 leaf results. The 15-chip
  readiness case includes an entire absent group and one ready replica per
  group. Use `node cluster/rtl.js --ready` to run only this application.
* [Yosys SAT](formal) checks three execution cores with preloaded images,
  all leaf bytes and independent delay choices. It found a wrong XOR result
  when the left link took six clocks. Changing the row from 17 to 19 clocks
  proved correct through six clocks. Seven produced another counterexample.
* [Regression tests](test.js) independently simulate 512 cases, check all
  16 binary gates and reject 16 image changes, including one that shortens
  a drive while preserving the entire row period.

## Architecture tradeoffs

The key constraint is a **fixed-time, data-independent interface between
roles**. Each child hides its internal program behind one result bit and a
known validity interval. This keeps the proof small at the cost of one relay
chip per internal node, one bit per leaf per row and a common clock. The
profile covers balanced trees with a uniform gate at each height. It cannot
certify arbitrary networks, dynamic voting membership or consensus under
failure.

The [multi-clock extension](fabric) moves the timing boundary to each
group. A hardware controller loads the verified words and synchronizes
launch. Monitors check actual output enables and the validity and row of
each scheduled read. A sequence-checked mailbox exports a whole group
decision vector. The final AND is available at a common consumer. Each
leaf receives only its own group's decision in this version.

## How original is the scaling result?

The reusable structure has precedents. The contribution here is a
machine-code checker for this particular execution and timing model.
Keep three comparisons separate.

| Prior work | Relationship to this experiment |
|---|---|
| [Lohrey and Maneth, Theorem 1(2)](https://www.eti.uni-siegen.de/ti/veroeffentlichungen/06-trees.pdf#page=7) | With a fixed deterministic bottom-up tree automaton and a parameter-free grammar, membership takes linear time in the compressed description. One distinct subtree per height gives logarithmic description size in a perfect tree. The theorem concerns tree membership. It does not verify chip timing. |
| [Abdulla et al., Parameterized Tree Systems, Example 1](https://dl.ifip.org/db/conf/forte/forte2008/AbdullaHDHR08.pdf#page=5) | The percolate protocol already computes OR from leaves to root in a parameterized binary tree. |
| [Matthews, Bingham and Sorin, Neo](https://scholars.duke.edu/publication/1252913) | Preverified components and network invariants establish safety for hierarchies of arbitrary depth and variable fanout. EasyVerify restricts topology and firmware and checks concrete bidirectional timing and deadlines. |

For a perfect tree with `N=2^H` leaves, the checker does `8H` local cases
and `2H` link checks on bounded-size role images. This describes work on
a compressed program. It does not give logarithmic deployment cost,
general distributed verification, or a proof that the physical system
matches that description. See the [timing and scale model](fabric/plan.js)
for the separate cost of instantiating local groups and joining results.
