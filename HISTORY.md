# Earlier single-engine results

This archived account describes the earlier prototype. For the current build, scope and status, see [README](README.md).

## Two uses of fast verification

1. **Preserve an existing waveform.** The compiler can merge holds, move TX rotations and put repeats around recurring behavior. The checker independently compares driven values, enables, sample instants, waits and branch behavior. A change of even one clock in a visible pulse fails this test.
2. **Change timing within an explicit contract.** A second search generates candidate SPI transfers. A monitor measures the resulting waveforms and rejects schedules outside the assumed device limits. Search then compacts each surviving schedule and validates its translation. This can increase modeled transfer speed. An exact waveform rewrite alone cannot do that.

## First results

| Firmware | Expanded words | Simple optimizer | Search | Symbolic check, median |
|---|---:|---:|---:|---:|
| UART TX | 23 | 9 | 9 | 31.31 µs |
| SPI full-duplex byte | 28 | 6 | 6 | 36.85 µs |
| I²C write-address probe | 44 | 16 | 16 | 72.19 µs |
| Request and response pulse | 11 | 9 | 9 | 30.10 µs |
| Return-to-zero stress case | 17 | 5 | 3 | 21.84 µs |
| 32-pulse sampled burst | 129 | 7 | 7 | 230.84 µs |

The strongest comparison is against the simple optimizer. It already merges compatible holds and finds compact packings of byte-identical loops. The search ties it on five examples. The 40% improvement on return-to-zero measures an intentionally irregular schedule. The 129-word source is a virtual expanded stream that fits the 64-word hardware only after compression.

The example SPI contract assumes a 60 MHz engine, a minimum of three clocks for each phase, synchronized MISO valid from tick five of a bit cell and one tick of margin at each end of the sampling window. The generator searched 288 schedules and accepted 162. Here are the two best size and clock-period tradeoffs within this search space.

| Image | Low / high ticks | Sample after rising edge | SCLK | One frame including guards and HALT |
|---|---:|---:|---:|---:|
| Fixed example | 6 / 6 | 0 | 5.00 MHz | 115 clocks |
| Compact, 6 words | 6 / 3 | 0 | 6.67 MHz | 91 clocks |
| Fast, 7 words | 3 / 4 | 3 | 8.57 MHz | 75 clocks |

The last schedule saves **40 of 115 frame clocks**. It samples near the end of the high phase and uses every bit of the allowed timing margin. All rates are derived from a hypothetical peer and clock. Use a real device's timing limits, synchronizer latency, pad delays and tolerances before connecting hardware. Host loading and launch time are excluded.

## Reproduce

Node.js 22 is sufficient for the compiler, dashboard generator and software tests. There are no npm dependencies. Run these commands from this directory.

```sh
node ev.js build examples/spi.ev out/spi
node ev.js check examples/spi.ev out/spi.hex
node ev.js tune examples/spi-window.json out/tuned
node test/suite.js
node test/bench.js out
node demo/build.js
node demo/smoke.js
```

Each build writes a word-per-line hex image, a little-endian binary for the loader and a disassembly. The archive includes prebuilt versions under `results/images`. Output paths passed to the CLI may be overwritten. The dashboard smoke test exercises its bundled logic with stand-in DOM and canvas objects.

For RTL comparison, install Icarus Verilog and VVP on PATH. The last command also requires Yosys with ABC and `chformal -lower`. The scripts use temporary directories and remove their own intermediate files.

```sh
node test/suite.js --rtl
node test/suite.js --rtl --full
node test/eda.js
```

## Evidence and limitations

- **Protocol behavior.** A separately written wire oracle checked 998 cases per version across the expanded, simple and search programs. It covers all transmit bytes, separate receive data, last-tick success, timeouts and both conditional paths. The tests also ran 512 extra byte cases, 1,000 seeded random programs and 3,072 tuned SPI cases. Fourteen deliberately changed programs were rejected. See `results/tests.json`.
- **Hardware agreement.** Icarus compared every output value, enable, received byte and status on each of 4,359,235 execution clocks across 5,587 runs. The host bench separately exercises loading, abort, restart, capacity and synchronization. These runs overlap the software tests.
- **Formal and synthesis.** Yosys proved 38 transition assertions on the core and found a timeout recovery witness. The flattened top synthesized to 6,451 generic cells including one scope metadata entry. The host bench passed on the zero-delay generic netlist. See `results/eda.json` and [formal checks](formal/README.md).
- **Host benchmark.** The table reports medians over nine warmed batches of 500 calls on Windows with Node 22.14. The supplied benchmark also records assembly plus both optimizers and checks, and a concrete sweep of 256 TX values using one deterministic input sequence. These compare different verification workloads. Neither measures developer productivity. Raw measurements are in `results/benchmark.json`.
- **Scope.** The loader runs one program at a time with one TX byte and one RX byte. There is no FIFO, autonomous multibyte stream, interrupt or arbitration support. UART is TX only. SPI uses mode 0. The I²C demo probes one address and reports ACK or NACK. These are functional subsets. The custom pulse and burst programs demonstrate reconfiguration.

