# Pairing two independent streams

[ev_join](join.sv) combines two words with a bitwise AND. Connect both
[mailboxes](elastic.md) to the same destination clock and use it for
`clk`. Connect each mailbox's destination valid, data, sequence and fault
to the corresponding join input. Return the join's two ready signals to
the mailboxes. Each producer must assert valid independently of ready and
hold its word and tag until transfer.

Both input transfers and the output transfer occur on the same rising edge.
When both inputs are valid and their tags match, a healthy join presents
the result immediately, even if the consumer stalls. Only a ready consumer
can release the two mailboxes. The join adds no queue. Its backpressure
path is combinational, so avoid loops and check timing if cascading joins.

A tag mismatch while both words are valid, or either upstream fault even
without a valid word, suppresses the output and both acknowledgements in
that cycle. The fault latches on the rising edge. Reset the join and both
mailboxes together before starting or recovering. Hold `rst_n` low through
at least one rising edge to clear the latch. Reset or fault cancels any
stalled output. The mailboxes check the expected tag on each stream.
The join checks equality alone and cannot detect two identically stale
words or a missing partner. A stalled consumer can delay progress indefinitely.

## Check the contract

Run from the repository root with Node.js and Yosys on PATH.

```sh
node cluster/fabric/join.js
```

The [formal harness](join_formal.sv) drives arbitrary inputs each cycle.
Temporal induction checks all cycle counts for eight-bit data with eight-bit
tags and one-bit data with two-bit tags. It checks atomic transfer, matching
tags, the AND result, fault suppression and persistence, reset recovery,
and stable output when producers hold stalled inputs without a fault or
reset. This is a synchronous safety proof for the join in isolation.

For each width, a seven-step SAT trace exercises a stall, transfer,
mismatched pair, blocked clean pair, reset and successful transfer.
Yosys reports an expected counterexample to the claim that the last
transfer cannot occur. See the logs and VCDs under `out/join/`.
