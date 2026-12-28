# Complete core transition check

Run `node formal/translation/core/prove.js` at the repository root with Node and Yosys on PATH. The runner prints the scratch directory under `out/translation-core/`. It copies [the ASIC core](../../../src/ev_core.v) unchanged for the two proofs and both loader traces. Only the negative controls edit scratch copies of the RTL.

## The theorem

For every binary state of one engine, every 64-word RAM image and every combination of synchronized inputs, the core has the same fetch, retirement and next state as [the ISA equations](refinement.sv). The correspondence is equality of 2,101 state bits.

| Comparison | Bits | What is checked |
| --- | ---: | --- |
| Architectural registers | 53 | PC, elapsed, remaining, TX shift, RX, value, output enable, running, done and fault |
| Instruction store | 2,048 | Every bit of every addressed and unaddressed word after a clock edge |
| Combinational observations | 33 | Current 32-bit fetched word and HALT retirement, separate from the state count |

Yosys maps the real writable RAM and exposes its 64 words and internal observation wires. The generated `words.vh` only wires up these ports. The specification reads the packed store at the current PC and decodes that word independently. The harness supplies no abstract instruction input, replacement memory or initialized firmware. The solver checks fetch and retire at an arbitrary instant. In a second query, sample 1 captures the reference next state from arbitrary old registers, RAM and inputs. Sample 2 checks the actual state after one rising edge. There are no input restrictions or initial-state constraints in either proof.

Equality therefore composes for any number of clocks given equal starting states and the same inputs. Synchronous reset clears execution state and preserves instruction memory. Only writes while idle and out of reset change the store, including a write on the launch edge. The universal check covers simultaneous controls, 6-bit PC wraparound, uninitialized counters and reserved instruction patterns. The latter follow the specified bit equations and need not be accepted by the assembler.

## Execution contract

* STEP issues once at age zero. Drive, sample and rotation use the old TX. Completion compares the low nine age bits to the encoded duration minus one. The repeat redirect subtracts the full span from fall-through when another trip is owed.
* WAIT checks the sampled pin through the inclusive deadline. A match on the final sample wins. A miss at expiry stops the engine, sets done and fault, and releases its pins.
* BRANCH selects the encoded target or fall-through. HALT retires when running, even on a chained handoff. Chaining keeps the pad latches, clears RX and counters, loads the next TX and restarts at zero. An ordinary HALT stops and sets done.
* Reset takes precedence over launch. Launch from idle clears status and pads. An idle engine otherwise retains its execution state.

## Evidence and boundary

Two bounded witnesses in `traces.ys` start with reset and explicitly load instructions using the core write port. One exercises double execution of a held STEP, an attempted active write, a last-tick WAIT hit, a taken branch and a chained HALT. The other drives pins and times out. Only these witnesses use the JavaScript ISA constructors. Eight additional scratch runs must find counterexamples for fetch aliasing, active writes, reset priority, repeated issue, an incorrect loop exit, a missed final sample, branch inversion and stale chained TX. Yosys `-falsify` expects a model for each witness and defect. Each has a VCD in the run directory.

This is a two-state digital refinement of one `ev_core` against the written equations. The assembler, source-to-word translation, equivalence of other ISA models to these equations, wrapper handshakes and payload banks, analog behavior, timing closure and firmware termination require separate evidence.
