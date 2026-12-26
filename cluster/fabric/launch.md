# Common-clock launch and deadline supervisor

[ev_launch](launch.sv) coordinates one fixed schedule across `N` local EasyVerify wrappers. Its inputs are synchronous to the wrapper clock. It adds no state to the wrappers or the tapeout design. Use a separate supervisor in each clock domain.

## Host contract

1. Reset the supervisor and wrappers together with `rst_n=0` over a rising edge. Load images and rows, then drain outstanding loader strobes. Configure `PERIOD` for 1–65536 ticks per row **including HALT**, `ROWS` for 1–64 rows and `ARM_LIMIT` for at least one readiness sample.
2. Broadcast `request` on `uio_in[7]`, select RUN on `[6:5]` and status on `[4]`. Hold the command and payload stable from before start through completion. Connect `uo_out[7:4]` to running, done, fault and ready, respectively. Include loader error `[3]` in the fault input and use `[2]` as echo.
3. Raise `start` while idle. A held level initiates one transaction. Edges during `busy` are ignored. Replaying a completed image requires a new rising edge while idle. Previous done bits may remain set until RUN.
4. Use `active`, zero-based `phase` and `row` for a local monitor. Drive `violation` before the next rising edge for any failing tick, including the last one. A one-cycle `success` pulse accepts completion. Observe the wrapper's registered result-read latency separately.

## Timing

The first of at most `ARM_LIMIT` samples with all nodes ready, none running and all echoes low raises the registered request. The final allowed sample counts. The table counts subsequent rising edges relative to that request.

| Edge | Expected state immediately after the edge |
| --- | --- |
| 1, 2 | Request high, echo and running still low |
| 3 | All wrappers launch, echo and running high, done clear |
| 4 | Supervisor samples launch, request drops, active tick 0 is visible |
| 7 | Echo returns low at tick 3 if execution continues |
| `3 + PERIOD × ROWS` | Final active tick, all done and none running |
| `4 + PERIOD × ROWS` | Final checks sampled, success pulses or trip latches |

Intermediate chained HALTs leave running high. The supervisor checks every running and done bit and both echo edges during the transaction. From accepting a start, completion or rejection takes at most `ARM_LIMIT + 4 + PERIOD × ROWS` more rising edges. If a very short run ends before echo drops, allow it to drain before the next command.

| Cause | Detection |
| --- | --- |
| 1 | Arm deadline expired |
| 2 | Node fault during a transaction |
| 3 | Readiness lost after issuing request |
| 4 | Unexpected echo vector |
| 5 | Early or incomplete launch, or stale done at launch |
| 6 | Early stop or done before final HALT |
| 7 | Running or missing done at final HALT |
| 8 | External violation on an active tick |

On rejection, `trip` and `cause` hold until reset. Request, busy and active drop. A trip **does not stop an already issued RUN**. Discard that transaction and reset the group before reuse. The supervisor observes public status only. Checking link ownership, data values or the timing of individual chained HALTs requires additional evidence from the program proof or a monitor connected to `violation`. The control logic still has a fan-out and status reduction across all local nodes. Budget those physical paths when sizing each group.

## Reproduce

Run `node cluster/fabric/launch.js` from the repository root with Icarus Verilog, Yosys and Node.js on PATH. The optional flags `--sim` and `--formal` isolate each suite. Logs and traces go to a new directory under `out/launch/`.

- [Simulation](launch_tb.sv) emulates three wrappers at 17×1, 19×3, 1×64 and 65536×1 ticks × rows. Each run checks delayed readiness, replay, held start, sticky rejection and 16 injected failures.
- [Temporal induction](launch_formal.sv) checks equivalence to an independent 16-slot timeline for two nodes, four ticks per row, two rows and three arm attempts. After one reset edge the solver may choose any subsequent reset, start, status vectors and violation on every cycle. The proof covers arbitrarily long runs **at these fixed parameters**. It checks the public schedule, success, rejection and cause stability. The simulation checks specific cause codes.
- Two separate 32-step SAT queries require witnesses for two successful transactions and for a final-tick violation with otherwise correct status. The expected counterexamples are saved as `twice.vcd` and `rejected.vcd`.
