# Single-lane loader proof

Run `node formal/translation/port/prove.js` with Yosys on PATH. The runner prints the scratch directory under `out/translation-port/`. It flattens unmodified copies of [the wrapper](../../../src/tt_um_easyverify.v) and [both engines](../../../src/ev_core.v) and exposes the existing internal nets as observation ports. The [harness](loader.sv) contains the independent predicates and next-state equations.

## Preconditions

For active operation, paired and burst modes are off, lane B is idle and the word count is at most 64. CLEAR payloads A5, B0 and B1 are excluded because they select special modes. The solver leaves all other register values and inputs free, including previous RAM contents, arbitrary incoming bytes, the synchronized request and lane A's busy state. Reset and deselection are checked even outside ordinary mode.

## Obligations

* The first query checks instantaneous control signals. A synchronized rising request selects the operation. CLEAR and ABORT reset lane A. Only the fourth accepted byte of a locally valid instruction can enable its write port. The address is the old word count. The independent checks cover reserved fields, repeat distance, write capacity, terminal HALT, forward-target bounds and loader errors. A RUN strobe starts lane A only when idle and ready, with the host byte on TX and chaining disabled. Lane B stays reset.
* The second query checks every allowed one-edge transition. It covers the three staging bytes, byte phase, word count, branch and repeat bookkeeping, last HALT flag, error latch, mode retention and the digital request synchronizer stages. Reset clears these loader registers. CLEAR clears the image bookkeeping while the synchronizer continues to run.

From phase zero, three accepted PUSH operations produce staging bytes `[b2,b1,b0]` from most to least significant. The fourth supplies `b3`. On a valid write the lane port sees `{b3,b2,b1,b0}`. The [core proof](../core/README.md) separately checks actual RAM updates and execution. [The loader simulation](../load.sv) drives concrete byte sequences through the public pins.

Four one-sample witnesses exercise CLEAR, a middle PUSH, a write at address 63 and launch of a 64-word image. These show the guards are satisfiable. They do not establish reachability from reset. An additional scratch run reverses byte staging and must find a counterexample on an accepted PUSH. Witnesses and this mutation use `-falsify`, so Yosys reports an expected model for each.

The proof concerns synchronous two-state logic at the sampled command boundary. It assumes the host presents the intended opcode and payload on the acceptance edge. It does not establish host timing, eventual acknowledgement, metastability behavior, paired or burst operation, full source-language legality or firmware termination.
