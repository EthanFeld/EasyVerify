# Proving all-or-none release by structural induction

Run from the repository root with Node.js 22 and Yosys on PATH.

```sh
node cluster/quorum/formal/prove.js
```

The runner compiles depth 40 and checks link timing on the packed words.
It separately [executes](../../../lib/sim.js) all 336 local input cases
clock by clock across all 42 images. It compares their message tables to
the [binary checker](../proof.js) and checks that all relay heights
agree. The four tables drive the [SAT harness](induction.sv). Heights can
differ in timing even when their messages agree.

## The induction argument

Choose any shard in a subtree. Write `v` for its three votes, `r` for
the conjunction of quorum readiness everywhere else in that subtree,
`u` for its subtree's upward vote, `p` for the incoming permission and
`g` for the observed shard's three RX bits. The contract is

* `u = r AND (at least two bits in v)` for either permission.
* Denial gives `g = 000`. A permission with `u = 1` gives exactly two
  ready replicas, preferring the two lowest indices when all are ready.
* A spurious permission with `u = 0` places **no** obligation on grants.
  The parent must rule this case out for a legal decision.

Yosys proves three Boolean implications universally. The base computes
a shard's outputs from all three replica tables and the coordinator,
with `r = 1`. The merge assumes only the contract on two disjoint child
subtrees. For a shard observed on either side, the new remainder is
its old remainder AND the other subtree's readiness. The relay table
must preserve both contracts. The root must broadcast the conjunction
of both readiness values and force both postconditions. Choosing any
shard on either side covers every replica. This argument applies at any
finite binary height for those tables. The timing certificate here covers
the specific compiled tree.

Two additional SAT obligations use that closed result. Any two successful
rows at the same shard share a granted replica, even if every vote changes
independently. Removing either remaining vote from a two-vote quorum when
all shards have quorum cancels both grants at **every** other shard. The
failed shard's own zero result follows from the root postcondition.

## Concrete controls

The runner requires a two-shard witness using the tables directly. Bit 0
is the lowest replica index.

| Votes on left / right | Original RX | RX with root word 17 bit 28 flipped |
|---|---|---|
| 011 / 110 | 011 / 110 | 011 / 000 |
| 011 / 100 | 000 / 000 | 000 / 000 |

The mutation changes just the data on the right branch of the successful
broadcast. The binary checker must reject it and SAT must find a violation
of the root implication. SAT also proves the extent of the error for every
all-quorate input. Every left shard gets its pair and every right shard
gets zero. At depth 40 that removes two grants at each of 2^39 shards,
or **1,099,511,627,776 missing authorizations** in a single row.

Inspect `out/quorum-formal/run-*/{sound,damaged}/` for generated tables,
solver scripts, logs and the witness waveforms. Run `yosys -s prove.ys`
in either directory to replay. The existential checks use `-falsify`,
so a log line saying `model found: FAIL!` is expected for those checks.

The SAT obligations cover two-state message semantics. They rely on the
separate binary and timing checks for causal sampling, fixed periods,
row boundaries and message delivery. Reported negative votes model
unavailable replicas. Lost wires, stale inputs, dropped messages, arbitrary
node behavior, durable writes and recovery are outside the theorem.

## A flat, end-to-end comparison

With Z3 on PATH, run the benchmark or inspect a single generated query.

```sh
node cluster/quorum/formal/flat.js
node cluster/quorum/formal/flat.js --smt 6 | z3 -in -smt2
node cluster/quorum/formal/flat.js --smt 3 --damaged | z3 -in -smt2
```

[flat.js](flat.js) uses the [cycle simulator's message tables](../replay.js)
without calling the binary checker or assuming the induction contracts.
It declares one independent Boolean per replica, connects each instance
with distinct upward and downward wires, and asks whether **any** RX bit
in one row can differ from a direct specification. The specification
ANDs every shard's two-of-three predicate, grants ready replicas 0 and 1
on success, and includes ready replica 2 only when one of the first two
is absent. Z3 can simplify the full problem with its default strategies.
This comparison checks functional outputs. It gives the flat encoding
the same abstraction over instruction timing as the induction step.

One run on Windows with Node 22.14.0 and Z3 4.15.5 x64 produced the
following observations. UNSAT excludes a bad RX bit for every vote vector.
The first query requires a counterexample with the same one-bit root
mutation as above.

| Depth | Nodes | Vote bits | SMT bytes | Build ms | Z3 wall ms | Result |
|---|---:|---:|---:|---:|---:|---|
| 3, damaged | 39 | 24 | 8,440 | 4.968 | 51.339 | SAT |
| 3 | 39 | 24 | 8,468 | 2.377 | 52.299 | UNSAT |
| 6 | 319 | 192 | 71,860 | 3.082 | 119.301 | UNSAT |
| 9 | 2,559 | 1,536 | 607,182 | 11.868 | 3,139.628 | UNSAT |
| 12 | 20,479 | 12,288 | 5,107,776 | 91.628 | 10,034.573 | Timeout |

Build time includes compilation, table extraction and SMT generation.
Z3 wall time includes process startup, input transfer, parsing and solving.
Each query has a 10 second wall budget. The script stops scaling after
a timeout or a case taking at least 5 seconds. A timeout leaves that
query undecided. Other encodings and strategies can perform differently.
For example, an exploratory depth-9 run with SMT `define-fun` aliases
took 9.31 seconds. The benchmark uses the faster explicit wire equations.
These observations support no extrapolation of solver times to depth 40.
