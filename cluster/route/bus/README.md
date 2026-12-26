# Four sensors on one UART wire

Each sensor has one sample to offer per time slot. Which sensor gets
the wire when several have new data? A [tree](..) of seven unmodified
[EasyVerify wrappers](../../../src) chooses a requesting sensor. A
second program on that same leaf transmits its byte. An eighth chip
listens. **One coordinated launch arbitrates 64 slots and can send 64
UART frames without a host decision in between.** The row clock and
priority counter are external.

## Run the experiments

From the repository root use Node 22, Icarus Verilog and VVP. The last
command also requires Yosys.

```sh
node cluster/route/bus/test.js
node cluster/route/bus/noise.js
node cluster/route/bus/prove.js
```

[The runner](test.js) stages firmware, inputs, proof reports, the full
observed trace and scored results under `out/grant-bus/run-*`. Use
`--quick` on the first command to skip the four uniform-load payload
sweeps. The [error experiment](noise.md) separately exercises a
three-sample sender on the same leaf.

## From a grant to a byte

The [firmware](programs.js) uses one point-to-point arbitration link
per child. On each leaf P0 and P3 connect to that leaf's same parent
wire. P0 is bidirectional, P3 is input only, and P2 joins a shared UART
line with an idle-high bias. P1 is unused. There is no centralized data
multiplexer. The [bench](bus_tb.sv) resolves the line and checks the
individual enables even if two drivers would produce the same voltage.

| Tick in each row | Activity |
|---|---|
| 0–5 | Lane A drives its request bit on P0. |
| 6–30 | Relays summarize requests upward, then route permission back to one leaf if any requested. |
| 31 | Lane A samples P0 into RX. Lane B branches on the same return via P3. |
| 32–331 | A granted B emits a low start, eight LSB-first data bits and a high stop on P2. Other leaves stay released. |
| 332–333 | All leaves release P2 before HALT. Both lanes start the next row together if one remains. |

A data bit takes 30 ticks, or 2 Mbaud at a nominal 60 MHz. Each 334-tick
slot can use 300 ticks for a frame. A full burst takes 21,376 execution
clocks. All rates here are calculated from digital timing. The simulation
uses abstract clock edges and does not establish a physical data rate.

Only the final released STEP of each arbitration path was lengthened.
[The image checker](../proof.js) checks those new words, including the
return sample at tick 31, the 334-tick period and a priority update one
clock before each row. Every leaf stores the request and payload as
separate TX bytes. The receiver connects the bus to both P1 and P3. A
reads eight cells and waits for a high stop. B captures start and stop
independently, so an idle slot (`11`) is distinct from a valid FF
frame (`01`). The host reverses the received data bits. The listener
uses the shared slot timing and does not recover an asynchronous clock.

## Checked results

The full [test](test.js) runs the same six batches on both topologies.
On the separate-chip baseline the bench reads each grant through that
leaf's public RX port, then forwards it as the RUN strobe of its own
UART sender. Only the offline reference sorts candidate indices by
`index XOR phase`. The test compares it with the actual grants, wire
owners, decoded payloads and framing flags. Every driven bit and enable
is also checked every clock.

| Offered load | Measured on each topology |
|---|---|
| All 16 request masks × 4 priority phases | 60 frames, four empty slots, 15 frames from each sensor |
| Four saturated 64-slot batches | Every byte from 00 to FF recovered, 64 frames per sensor |
| Weighted 64-slot batch | 32, 16, 8 and 8 frames from sensors 0 through 3 |

The [reservation checker](../calendar.js) derives the weighted sequence
`0 1 0 2 0 1 0 3`. Under continuous contention the service intervals
are 2, 4, 8 and 8 slots. Each sensor gets a turn within four slots under
ordinary rotation. An empty priority owner yields its slot to a requester.
Data is pre-staged per slot. Denied samples expire. A queueing application
would need a separate policy for retry and acknowledgement.

| Cost in this simulated host schedule | Separate UART senders | Paired leaves |
|---|---:|---:|
| Wrappers including receiver | 12 | 8 |
| Initial image loading, clocks | 1,778 | 2,114 |
| Coordinated RUN commands per 64 slots | 128 | 1 |
| Clocks per fresh batch including host I/O, after loading | 22,144 | 22,673 |
| Clocks to replay staged data including readback | — | 21,770 |

The paired design saves four chips and eliminates mid-burst host control.
It takes 529 more clocks for a fresh batch in this simulation. The
baseline uses parallel host interfaces, a direct one-clock RX read and
a serialized arbitration followed by transmission. The paired schedule
spends 903 clocks staging data, four launching, 21,376 executing and 390
reading counts and both RX lanes. Other host schedules can change the
comparison.

**Failure and recovery.** Two extra runs use the staged weighted batch.
Forcing a low stop at the receiver input in zero-based slot 13 preserves
the first 13 committed bytes. The data lane stops with fault, while all
64 frame indicators and grants complete. Replaying without restaging or
reloading recovers all 64 bytes. This is whole-batch replay. Consumers
that already used the prefix would need to suppress duplicate effects.

## What is proved

[The Yosys runner](prove.js) preloads both actual instruction memories
on private copies of the two execution cores. [Temporal induction](paired.sv)
checks arbitrary request and payload streams and arbitrary choices to
chain or finish. For the ordinary sender the two synchronized grant
inputs must agree at tick 31. The proof checks the recorded raw grant,
the complete transmit waveform, silent denials, exact joint retirement
and release at the row boundary. It does not require the leaf to know
which other sensors requested service.

For the [majority sender](majority.js) the proof covers every history
of observations at ticks 29, 30 and 31. The transmitter follows their
majority. The recorded A-lane bit is still the final sample. A SAT
witness shows observations 0, 0, 1 recording one while the sender stays
silent. For either image a separate witness shows how inverting the
sender's grant tap throughout can cause an unauthorized start. Inspect
`proof.log` and the VCD files in the printed run directories.

[Receiver induction](receive.sv) allows a different synchronized wire
value on every tick. Lane A shifts in the samples at ticks 80, 110,
140, 170, 200, 230, 260 and 290. A low stop at tick 320 prevents that
row and all remaining data rows from retiring. Lane B still retires the
start and stop observations at ticks 50 and 320 for every scheduled row.
These instants fall 15 clocks into each cell plus the three-clock
drive-to-sample delay. For example, data bit zero starts at tick 62 and
the receiver samples it at tick 80. Both receiver outputs stay released.

Composing the local property with the tree's single-winner guarantee
requires correct wiring, timing, synchronized rows and valid grant
observations. Majority protection requires at least two correct samples
per leaf, with aligned launches in the tested profile. The induction
checks preloaded leaf and receiver cores separately. Control strobes,
memories in the host wrapper, interconnect and the complete system are
exercised in RTL simulation. No electrical behavior or board execution
is claimed here.
