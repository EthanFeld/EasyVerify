# Who actually got the grant?

Four sensors request the same wire. The first needs a turn every two
rows, the second every four, and the last two every eight. With all
four requesting on every row, the last 64 rows gave them **32, 16, 8
and 8 turns** respectively. If the preferred sensor is idle, another
requester can use the row.

The [runner](rtl.js) builds the `sensors` example, reads the actual program
binaries and connects the generated [calendar controller](calendar.js) to
P3 on the three internal nodes of a seven-chip tree. Controller updates
continue across bursts. The row counter holds during readback, host waits
and refill. An independent check expects the repeating priorities
`0 1 0 2 0 1 0 3`. The first 128 rows exercise all 16 masks at all eight
slots. The RTL issued **120 grants**, one for each nonempty row. A fixed
slot calculation on those same inputs gives 64 grants if the wire stays
unused whenever its priority owner is idle. This comparison counts
occupied rows and excludes host and link overhead.

Full contention then lasts 64 more rows across a refill. The longest
observed waits, including the grant row, were 2, 4, 8 and 8 rows. Host
stalls extend wall time, so these figures describe service in rows.

## Replay

Use Node.js 22, Icarus Verilog and VVP from the repository root.

```sh
node cluster/route/rtl.js
node cluster/route/rtl.js --full
```

| Run | Burst launches | Rows | Leaf RX bytes checked |
|---|---:|---:|---:|
| Default | 57 | 1,928 | 14,000 |
| Full, including the default workloads | 130 | 4,880 | 46,896 |

The totals include the weighted example. They exclude three deliberately
faulty runs. Each run creates a fresh directory under `out/route-rtl/`.
Open `results.json` for counts and `sensors-4/rx.txt` for the weighted
trace. Each line gives the decimal row, hexadecimal input mask and
hexadecimal output mask. Client zero occupies the least significant bit.

## Checks at the pins

The [testbench](route_tb.sv) uses whole [Tiny Tapeout wrappers](../../src)
and resolved bidirectional links. It loads each program through public
commands once per scenario. Different burst lengths exercise the row
store, including the first hidden address after a shorter refill.

- Every execution clock checks status, drive enables and driven values.
  Two drivers on a wire fail the run even if they drive the same level.
  A flat oracle derives the expected summaries and replies directly from
  each subtree's range of input indices.
- The host reads every completion count and every leaf RX byte. A second
  oracle scans requests in increasing XOR rank and checks eligibility,
  exclusion, use of every requested row and service deadlines. For
  exclusive scans it folds bits in index order and compares each leaf's
  output with the accumulator **before** processing that leaf.
- With two, four and eight clients, each of XOR, OR, AND and XNOR sees
  every mask. The full suite also exercises all 2,048 eight-client
  request and rotating-priority combinations, then selected sixteen-client
  streams on 31 wrappers. Continuous contention reaches the service
  bound of 16 rows at that size.

Nine launch and link schedules include simultaneous starts, alternating
skew, mixed delays and skew accumulating by one edge per level in either
direction. Delays range from three to five clocks. The first priority is
ready before RUN. Later priorities change `depth - 1` clocks before their
root row. These are sampled combinations in synchronous digital simulation.
The [image checker](proof.js) reasons over the full timing envelope under
its own assumptions.

## Three ways to get the wrong result

All four clients request every row in each control. Ordinary one-hot
checking misses two of these failures.

| Injected fault | Observed leaf mask | Independent rejection |
|---|---|---|
| Hold P3 at zero | `0001` every row | Client 1 still has no grant after four rows |
| Invert the grant reaching client 1 | `0011` on row zero | Two owners |
| Change priority one tick late | `0001` twice | The second row should grant `0010` |

The last case launches leaves at tick 0, relays at 1 and the root at 2,
with five-clock links. The relay samples P3 at local tick 5. A priority
issued at the root's row start reaches it at local tick 6, so it still
uses the previous priority. Moving the update one tick earlier supplies
the new bit in time. The offline scorer catches these failures. The
unmodified chip itself does not detect a plausibly driven wrong bit.
