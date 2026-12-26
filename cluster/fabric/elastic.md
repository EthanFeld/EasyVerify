# Independent-clock mailbox

Use [ev_elastic](elastic.sv) between two locally synchronous components. It holds one outstanding word. Each word incurs a full request and acknowledgement round trip. Parallel links can operate concurrently, but an individual link cannot accept a second word while its first word is pending.

## Transfer contract

- Set `WIDTH` and `SEQ` to positive bit widths. The producer supplies `src_data` and `src_seq` and holds them with `src_valid` until a rising `src_clk` edge with `src_ready`. That handshake stores both fields and toggles the request.
- Two destination flip-flops synchronize the request. At the next destination edge, the receiver compares the held sequence number with its expected value. On a match it presents the captured fields and asserts `dst_valid`. They remain stable until a rising `dst_clk` edge with `dst_ready` and `dst_valid`.
- Only that destination handshake acknowledges the request and increments the expected sequence number, starting at zero and wrapping modulo `2**SEQ`. The acknowledgement crosses two source flip-flops before the source becomes ready again.
- A mismatch, including an immediate duplicate, gap or stale tag, latches `dst_fault` without delivering or acknowledging the word. Both ends stop accepting transfers. Observe the fault in the destination domain. A repeated tag after a full wrap is indistinguishable from the expected tag. Sequence checks alone do not detect data corruption or a missing final word.
- Reset is synchronous and active low on each side. Coordinate both resets, keep each asserted across at least one local rising edge, and resume traffic only once both have been released safely. Reset discards any pending word, clears the fault and starts a new stream at zero. Resetting just one endpoint can lose or replay traffic.

## Timing and physical implementation

In the digital model a request reaches valid or fault within three subsequent destination rising edges. Even an always-ready destination consumes it on a later edge. After consumption, ready returns within two subsequent source edges. A stopped clock or sustained backpressure can delay progress indefinitely. Any system-level deadline must account for clock rates, synchronization and stalls.

The data and sequence bits cross as a **held bundle**. Only the two toggles use synchronizers. Constrain every bundle path, including the tag comparison and its control paths, to settle before the destination capture edge. The earliest capture is roughly two destination periods after launch, so budget for setup, uncertainty, skew and implementation margin. Check those paths even when the clocks are declared asynchronous. Verify synchronizer placement, preservation and metastability reliability on the actual target. The `ASYNC_REG` attributes alone give no physical guarantee.

## Reproduce

From the repository root with Node.js, Icarus Verilog, Yosys and yosys-abc on PATH, run

```sh
node cluster/fabric/elastic.js
node cluster/fabric/elastic.js --wide
```

Use `--sim` or `--formal` for a single suite. Each run writes to its own directory under `out/elastic/`.

| Check | Scope |
| --- | --- |
| Icarus simulation | 6/10, 14/4 and 10/10 ns source/destination periods. Each transfers 257 eight-bit words with 16 four-bit tag wraps, a long stall and randomized backpressure. Negative tests inject duplicate, skipped and stale tags and exercise coordinated recovery, including reset with a stalled word. |
| Yosys bounded SAT | 26 global steps including reset, two-bit data and tags. After the initial reset sequence the clocks, valid, ready, data and tags vary independently. A separate handshake scoreboard checks capacity, payload and tag agreement, stalled output stability, fault behavior and the local edge bounds. |
| Reachability | Two additional SAT queries require witnesses for two completed transfers and for rejection. These deliberately falsify the claim that each event is unreachable, so the log shows two expected counterexamples. See `delivered.vcd` and `rejected.vcd`. |
| Unbounded safety | [The ABC PDR harness](elastic_pdr.sv) drives the same scoreboard under arbitrary clock interleavings after coordinated reset. It checks two data bits and two tag bits by default. The separate `--wide` run checks two data bits and eight tag bits. Disabling the sequence comparison in a local test copy must produce a failure. |

The induction result extends the digital safety properties beyond the SAT horizon at the tested widths. It does not establish eventual progress, analog clock-domain crossing safety, or a fixed latency for the whole cluster.
