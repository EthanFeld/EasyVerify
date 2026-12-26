# Who gets the next slot?

With 64 competing requesters, a continuously active requester wins within
**64 accepted slots** even if every other request changes arbitrarily.
The bound is tight. A requester that loses 63 times must win on its next
accepted slot if it keeps asking. When any request is present exactly one
requester wins. When no one asks, no one wins.

Run this from the repository root with Node 22 and Yosys on PATH.

```sh
node cluster/route/formal/prove.js
```

The [runner](prove.js) creates a fresh directory in `out/grant-formal/`.
It records the specialized RTL, Yosys scripts, logs, example VCD traces and
`schedule.json` with the exact instruction words and timing checks.

## From individual cores to the service guarantee

1. **Check the implementation of a single role.** The [role harness](role.sv)
   specializes a local copy of the [real core](../../../src/ev_core.v)
   with the corresponding instruction memory, plus read-only observations
   of the shift register and timing counters. For each of seven heights a
   100-step SAT problem checks one complete 97-tick row. The harness allows
   arbitrary TX bytes, both priority values, every combination of child
   requests and either parent permission. All pins are unconstrained outside
   the scheduled samples. For every tick it checks output enables, driven
   bits, running PC range, status and retirement. The leaf RX byte must
   equal the zero-extended permission. At HALT a chained execution must
   return to the exact entry state with a fresh TX byte. This last property
   lets the next row use the same argument.
2. **Connect those roles.** The [machine-code checker](../proof.js) reads
   the same images. The runner compares the resulting read and drive times
   with the independent SAT schedule. It checks twelve parent-child
   positions in both directions, assuming a common clock, fixed adjacent
   launch offsets of at most one edge and 3–5 ticks of link delay. It
   checks an external phase update five clocks before the root starts each
   row. Each internal chip of height h receives phase bit h−1 on P3.
   Induction up the tree supplies the two child request summaries to each
   [grant cell](cell.sv). Starting with permission at the root, induction
   back down delivers each grant to the corresponding leaf. All 127 cores
   are represented by seven roles in this step.
3. **Check all subsequent slots.** The [service proof](service.sv) composes
   63 copies of that same cell. A separate flat oracle compares an arbitrary
   watched requester against every active request, ranked by unsigned
   `requester XOR phase`. Yosys temporal induction checks the exact winning
   criterion, exclusivity, membership, availability and the waiting bound
   for arbitrarily long executions. The watched index is chosen freely at
   startup and stays fixed. The controller model starts phase at zero and
   increments it modulo 64 on every accepted slot, including an empty one.
   During pauses both phase and the count of consecutive misses hold.

The key invariant is
`misses <= (phase - watched_index - 1) mod 64`.
The right side counts slots since the requester last had highest priority.
When it wraps to zero, that requester either won or was absent, so its
miss count also resets. All other accepted slots can add at most one miss.
The argument allows unlimited pauses. It gives no wall-clock guarantee
if the host stops advancing slots.

## Connected checks and deliberate failures

The [wire harness](tree.sv) also instantiates three and seven concrete
preloaded execution cores. For a single row it checks every request and
phase, every permitted adjacent launch skew, arbitrary idle line values
and an independent choice of 3, 4 or 5 clocks on each wire direction
at every tick. P3 supplies a stable synchronized priority bit. It checks
for contention, faults, premature or late completion and wrong RX bytes.

| Trace | What the solver must demonstrate |
|---|---|
| `tree-2/wrong.vcd` | With all four requesting at phase 3, tying root P3 low silently grants requester 1 instead of requester 3. The result is still one-hot and no core faults. |
| `service/last_chance.vcd` | With all 64 requesting, index 63 waits 63 accepted slots and wins slot 64. |
| `service/starved.vcd` | Freezing phase at zero leaves requester 1 waiting for 64 slots. Every individual grant still goes to an active requester. |

These witness queries use `-falsify`. The expected counterexamples appear
as `model found: FAIL!` in the logs. Missing a witness fails the run.

The 64-requester result is a composition of role proofs, checked timing
and induction on a logical tree. It assumes the correct images, wiring,
phase distribution and row sequencing. It does not include a physical
grant consumer, host loading, analog timing or reset during service.
The [public-port regression](../rtl.js) separately exercises the wrappers
and loader. A faulty external phase source can break fairness while
preserving mutual exclusion.
