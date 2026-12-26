# Optional arrival deadline

[ev_skew](skew.sv) watches the destination valid bits of all leaf mailboxes in the result clock domain. Set `SKEW_LIMIT` on [ev_forest](forest.sv) to the maximum allowed separation between the first and last visible result for one batch, in **sink clock edges**. The default of zero disables the check and elaborates no counter.

For a positive limit, the first rising edge `t` with some but not all valid bits high starts the wait. Seeing all bits high at any edge through `t + SKEW_LIMIT` succeeds. A missing bit on that final edge latches `timeout` immediately after the edge. For example, at limit 3 a first arrival at edge 10 gives the other groups through edge 13. Arrival at edge 14 is too late.

- Empty input before a batch can last indefinitely. After a partial arrival, even a return to empty cannot restart or cancel the deadline.
- Full visibility clears the wait. A downstream stall can hold all results valid indefinitely without a timeout. The forest consumes all leaf results together.
- A timeout raises forest fault and suppresses result delivery and acknowledgement. Late arrivals cannot clear it. Use coordinated reset of the forest and mailbox endpoints for recovery.

Choose a positive limit only with a bound on the relative arrival times, accounting for input skew, local execution, clock ratios and mailbox crossing time. The timer cannot detect a missing entire batch or a stopped sink clock. Sequence checks and local fault reporting remain separate.

## Reproduce

Run `node cluster/fabric/skew.js` from the repository root with Node.js and Yosys on PATH. For three inputs at limits 0, 1 and 3, [the checker](skew_formal.sv) proves the timeout behavior by temporal induction. After one reset edge, all valid vectors and subsequent resets are arbitrary. For positive limits a separate shift register records partial arrivals until a full set clears them. An outstanding arrival reaching the end of that history with a missing result defines expiry.

Seven SAT witnesses exercise the disabled case and, for each enabled limit, arrival exactly on the deadline followed by a stall, late arrival after expiry and withdrawal to empty while waiting. Each query requires a counterexample to the opposite outcome. The scripts, logs and VCD traces are under `out/skew/`.
