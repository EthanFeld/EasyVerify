# From input votes to a delivered result

For two groups of two replicas, a result may appear only if both groups
supplied votes for the same turn. Its value must be
`(a | b) & (c | d)`. The proof starts at the local input handshakes,
includes firmware loading and execution, and ends at the consumer. Neither
group needs to share its clock with the other or with the consumer.

From the repository root with Node.js 22, Yosys, yosys-abc, Icarus Verilog
and VVP on PATH, run

```sh
node cluster/fabric/endtoend/prove.js
```

[The runner](prove.js) builds a fresh profile and writes netlists, logs,
the SAT witness and the two deliberately damaged test copies to a new
directory under `out/endtoend/`. No board is needed.

## Exact scope

| Setting | Value |
|---|---|
| Local tree | Two leaves and an OR root, three full [chip wrappers](../../../src/tt_um_easyverify.v) per group |
| Local program | One row, 17 execution ticks, five-clock links including two additional pipeline stages |
| Interconnect | Two [mailboxes](../elastic.sv), two-bit tags starting at zero, one atomic [AND join](../join.sv) |
| Reset and faults | Coordinated startup reset. No later reset, injected corruption or peer arrival deadline. |
| Inputs | Arbitrary votes and input valid on each stream. Arbitrary consumer readiness and clock interleavings, including coincident edges or stopped clocks. |

The result covers arbitrarily long digital executions **for this profile**.
It includes repeated sequence-number wrap. The reasoning has two stages.

## 1. Prove a local interface for the full program

A single [island](../island.sv) includes the loader, program and byte
memories, both lanes of each wrapper, the launch monitor, links, checks
and readback logic. The [refinement harness](refinement.sv) places an
[interface model](contract.sv) beside it. The model accepts at most one
outstanding input, computes the OR, holds an offered result until taken
and advances the tag only on transfer. It may wait arbitrarily before
accepting or offering. The hardware's own ready and valid signals provide
concrete choices of these delays. The harness checks that these choices
reproduce ready, valid, tag, fault status and every **valid** data bit.
An invalid result bus is irrelevant because the mailbox samples only
a valid handshake.

Yosys maps the memories and emits a single-clock AND-inverter graph.
[The reachability checker](island.js) starts all latch bits unknown,
executes a reset edge and follows the actual 448-cycle ROM upload.
The independent timing expectation allows seven refill cycles, accepts
a row at local slot 7 and offers its result at slot 45 if input is
immediately available. Either handshake can stall indefinitely. A batch
uses 46 local cycles excluding stalls and the one-time upload.

For each expected slot, tag and pending vote pair, the checker maintains
a vector of known zeros, known ones and unknowns. An unknown denotes
both Boolean possibilities. AND and inversion conservatively propagate
these sets. At acceptance the checker considers idle and all four
possible vote pairs. At publication it considers both consumer responses.
Other unused inputs are unknown. When two histories reach the same
class, differing bits widen to unknown, and that class is checked again.
Any unknown on a required observation fails the check. Once the worklist
is empty, every successor is covered by the stored classes. This
fixed point is the induction argument. The tested build reached 1,088
classes with 1,364 transition evaluations including revisits.

## 2. Prove the clock crossings and join

The [forest scoreboard](forest_formal.sv) instantiates the production
[forest](../forest.sv), with both islands replaced by the same checked
interface model. Independent delay choices allow the model to be faster
or slower than the concrete islands. The runner adds two passive probes
per group on a temporary RTL copy to observe the mailbox input handshake
and readiness. The data oracle uses only external handshakes.

Yosys converts the independent clocks to a common formal timeline. ABC
property-directed reachability (PDR) proves the following for all
interleavings after the startup reset.

- Each input can get at most two accepted votes ahead of the consumer,
  one in the island and one in its mailbox. A two-entry reference FIFO
  for each input records the OR of the accepted pair.
- An offered result has both inputs pending, the expected next tag and
  the AND of the two oldest recorded decisions. It remains stable under
  backpressure. No spurious trip or fault occurs.
- Once both mailboxes have accepted a result, the consumer sees valid
  within three subsequent consumer rising edges. After consumption each
  mailbox is ready again within two subsequent local rising edges.

A separate 90-step SAT query produces `rollover.vcd` with a stall,
resumption and a transfer after the tag wraps from three to zero.
Only this witness fixes clock levels and input availability. The runner
then requires failure when both leaves use the first input, and when
the final AND becomes OR. Finally it runs the unmodified six-wrapper
RTL on all 16 input combinations with a stalled consumer. That simulation
checks the real cycle timing, which the relaxed SAT witness does not model.

## Boundaries of the result

This is a compositional proof. It trusts the Yosys transformations,
the local ternary checker, the interface mapping and ABC. It does not
establish other widths, programs, row counts or topologies. A stopped
clock, silent producer or permanently blocked consumer can prevent
completion. The edge bounds require those edges to occur. Physical
clock-crossing constraints, metastability, board behavior and ASIC
timing remain separate obligations. See [mailbox timing](../elastic.md)
and the [optional arrival deadline](../skew.md).
