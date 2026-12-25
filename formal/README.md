# Proving execution safety

From the project root, run with Yosys on PATH.

```sh
cd formal
yosys -Q -s prove.ys
```

The script requires a modern Yosys with `chformal -lower`. On Yosys
0.66+228 it returned exit code zero with both PASS messages. The first
SAT query found no violating transition across 43 assertions. The second
query deliberately uses `-falsify` to **require** a witness. Yosys prints
`model found: FAIL!` when it refutes the claim that recovery is impossible.
The script stops with a nonzero exit code if either check is unsuccessful.

## What the solver checks

The harness reads the actual `ev_core.v` and observes instruction, elapsed
time, shift register and repeat counter through Yosys observation ports.
All 64 writable words are included. There are no memory cut points.

* The first query uses two time steps, representing one rising edge.
  Step 1 allows any initial register and RAM values, reset, write,
  address, data, start, chain, TX and synchronized pins. Step 2 compares the
  resulting state with snapshots of step 1. The first step is skipped
  only because no previous edge exists yet.
* Synchronous reset establishes the `legal` invariant, and every transition
  from a legal state preserves it. Thus after reset, running and done
  never coincide, a fault means done with pins released, and a running
  instruction's age stays inside its duration. This induction argument
  applies for arbitrary execution length.
* Local assertions check idle retention, restart, write-at-launch to word
  zero, stability of the active word on a stationary PC, drive and sample
  modes, TX rotation, STEP holds, repeat arithmetic, WAIT match priority
  and timeout, branch targets and HALT. A chained HALT must retain both pad
  latches, load the next TX, zero RX, clear repeat and duration counters
  and restart at word zero. The retirement signal identifies exactly
  running HALT cycles. The wrapper's payload banks and their indexing are
  checked separately in simulation. The assertions do not prove all possible RAM
  read-after-write relationships.
* The second query starts with reset, loads two instructions via the write
  port and launches on the second write. The solver chooses the words and
  input samples. A valid witness enabled P0 at step 5, timed out and released
  the outputs at step 6, and resumed at PC zero without fault at step 7.
  Other satisfying witnesses may choose different pins.

As a negative control, a scratch copy of the RTL changed the STEP issue
guard from `elapsed == 16'd0` to `elapsed >= 16'd0`. This erroneously
repeats side effects during a hold. The first query rejected it with
exit code 1. To repeat the check, make the same edit in a disposable
copy of the project and rerun the command above.

These are two-state digital core checks. Firmware termination, complete
protocol compliance, compiler equivalence, wrapper synchronization,
physical timing and electrical behavior are outside the proof.
