# When a grant bit lies

With all four sensors requesting at priority 3, sensor 3 should be the
only sender. Flip the final permission bit going to sensor 0 just as it
samples the pin. The original transmitter drives too. The [RTL
test](noise.js) reproduces this collision in slot 3, checking the actual
enable mask 1001 even when both senders drive an identical start bit.

A [22-word program](majority.js) protects the transmitter. The old
16-word program sampled at tick 31. The new one takes a majority over
ticks 29, 30 and 31. If the first two are zero it can already select
silence. Otherwise a final branch selects the send or idle path. Both
variants start any frame at tick 32 and finish the row at tick 333.
The extra six instructions cost **zero additional slot clocks**.
The original lane A still records the single sample at 31. Its RX byte
serves as a diagnostic. Trust the observed owner and receiver for delivery.

## Which errors does that cover?

The last relay drives the return during the half-open interval [24,30).
Aligned starts and a delay of 3 through 5 ticks let the three reads see
only ticks 24 through 28 of that interval. The ordinary single-sample
tree allows adjacent start skew of one. The first additional read could
see tick 23 with that skew, so this variant requires aligned starts on
the last hop or a separately verified timing budget.

For each sender independently, any one of its three synchronized samples
may be wrong. At least two still give the correct value. This preserves
the exact owner and payload whenever the upstream grant was right.
Two wrong samples on a wire can defeat the scheme. It cannot repair a
false grant generated earlier in the tree, a faulty payload or a
permanently active driver.

## Evidence

Run these from the repository root.

```sh
node cluster/route/bus/noise.js
node cluster/route/bus/prove.js
node fpga/tang20k/grant/check.js
```

- The software test runs all eight three-bit histories with all 256 TX
  bytes, checking every drive tick and all ten UART cells.
- The [paired RTL bench](bus_tb.sv) instantiates eight full wrappers.
  A two-bit selector per leaf chooses no change or one inversion at one
  of the three samples. The 256 rows cover every joint upset pattern
  once, varying traffic with the row. These are 768 individual pin
  inversions. In 175 rows the raw grant vector was wrong. The bench
  observed 240 correct frames, 16 idle slots and zero collisions with
  the new image. Both lane A and lane B hear the same corrupted wire.
- [Induction](prove.js) checks the preloaded cores with arbitrary
  payloads, synchronized input histories and chained rows. The SAT
  witnesses include raw grant one with a silent transmitter and the
  failure from a persistently inverted grant.
- The [Tang Nano 20K run](../../../fpga/tang20k/grant) uses common
  fault timing on all four final links. Its 256 requests cover all
  request masks and priority settings at all four fault settings.
  That is a different experiment from the independent selector sweep.
