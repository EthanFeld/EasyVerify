# Did the routed chip answer in time?

The paired and burst fixtures drive the same external requests into RTL and a
delay-annotated copy of the routed chip. Every 16.666 ns, one picosecond before
the falling edge, the recorder compares dedicated outputs, output enables and
enabled pad values. Each fixture also checks its own expected transactions.

* [Pair](../rtl/tb_pair.v) checks independent completion, abort, timeout and
  recovery, illegal programs and return to four-pin operation.
* [Burst](../rtl/tb_burst.v) fills both 64-byte stores, runs at unequal rates,
  checks indexed RX and exercises interrupted transfers and reset.

## Measured results

[Run 51756604925](https://github.com/EthanFeld/EasyVerify/actions/runs/51756604925)
replays the [frozen layout](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056)
with the [d5a635e adapter](https://github.com/EthanFeld/EasyVerify/tree/d5a635eddc9612e456dcecf9c7dfd337f7d2e1f3/timing).
The columns give the first ACK delay in picoseconds and the number of
matching sample clocks in each test. Both tests measured the same ACK delay
at each corner. These delays describe one transition. Static timing analysis
checks worst-case paths.

| Corner and job log | RTL | Wire only | Wire + cell | Pair | Burst |
|---|---:|---:|---:|---:|---:|
| [Fast, 1.32 V, −40 °C](https://github.com/EthanFeld/EasyVerify/actions/runs/51756604925/job/160001737739) | 0 | 180 | 1,060 | 1,405 | 9,728 |
| [Typical, 1.20 V, 25 °C](https://github.com/EthanFeld/EasyVerify/actions/runs/51756604925/job/160001737405) | 0 | 213 | 1,562 | 1,405 | 9,728 |
| [Slow, 1.08 V, 125 °C](https://github.com/EthanFeld/EasyVerify/actions/runs/51756604925/job/160001737750) | 0 | 272 | 2,420 | 1,405 | 9,728 |

All 11,133 samples matched in each corner, for 33,399 comparisons across
the three runs. Each corner contains 37,663 timed cell instances. The adapter combines
100,457 IOPATH records into 70,282 pin pairs, including 6,269 zero-delay
arcs. It maps 76,601 of 76,625 interconnect records to sink pins. The
remaining 24 terminate at top-level ports and are omitted from the delay model.
The routed netlist SHA-256 is
`d4636fefdc2eca9784ebc6446fbbf5dce523c61cdb9404ddc7c0aa05522ece05`.

## How to tell the delays took effect

The fixture timestamps the first rising ACK at the chip boundary relative to
the preceding rising clock. RTL must give 0 ps. A second run retains wire
delays but disables cell annotation. The fully annotated ACK must come later
than this control and before the next falling clock. A missing or ignored
annotation cannot silently produce a pass.

The [adapter test](test.js) separately drives a buffer with known delays. It
checks the rise and fall times with and without annotation and rejects four
malformed fixtures. Run `node timing/test.js` with Node 22 and Icarus, or
pass the IHP standard-cell Verilog directory to test the PDK buffer.

## Reproduce the routed run

The [workflow](../.github/workflows/timing.yaml) reads the two artifacts from
[GDS run 51735538056](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056).
It compares the submitted RTL and configuration byte by byte with the checkout,
uses the PDK from the submission metadata, and logs the netlist and SDF hashes.
If artifacts have expired, run the GDS workflow on the chosen revision and
provide its run ID to **Post-route delay replay**. Regenerated layouts may
differ. Each run uses the netlist and SDF from its own final layout.

For local replay, unpack `GDS_logs`, set `FINAL` to its `runs/wokwi/final`
directory and `CELLS` to the matching
`ihp-sg13cmos5l/libs.ref/sg13cmos5l_stdcell/verilog` directory. Run from
the chip repository with Node 22 and Tiny Tapeout Icarus 13.

```sh
node timing/test.js "$CELLS"
for corner in nom_fast_1p32V_m40C nom_typ_1p20V_25C nom_slow_1p08V_125C
do
  node timing/run.js "$FINAL" "$corner" "$CELLS"
done
```

## Scope

[prepare.js](prepare.js) handles this flat OpenROAD netlist and SDF dialect.
It keeps the IHP functional models and UDPs, assigns simple instance names
and creates unconditional specify paths for Icarus. For each pin pair it
takes the largest supplied rise and fall separately over delay triplets,
input edges and conditional arcs. It rounds to picoseconds, clips negative
delays to zero and counts empty polarities. Each internal sink gets its own
continuous-assignment delay from the SDF interconnect record. The replay
reports any omitted wire segments ending directly at top-level output ports.

This is a propagation-delay experiment on selected transactions. Collapsing
conditions can change glitch behavior. The adapter connects timing-check
inputs directly, so setup, hold, pulse width and recovery checks remain the
responsibility of static timing analysis. The tests do not model analog
behavior, metastability or board wiring.
