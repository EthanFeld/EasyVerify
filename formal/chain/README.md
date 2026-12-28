# Follow one SPI transaction from specification to gates

Open the saved [interactive walkthrough](../../demo/chain/index.html) in a browser.
It works offline. Select **Load firmware** to watch the public loader, then
**Exchange 0x96** to see the first eight rising edges. The target returns
`0x53` and the host reads `0x96`. Click **b6** to follow the second bit to
word 12. In the fault grid, choose **Early deselect** at **b1**. Case 42
keeps the first seven bits of `0xB5`, giving RX `0x5A`. Choose **See recovery**
to watch case 43 succeed without reloading. The page includes both raw pin
recordings, the contract, source, binary and [run summary](results.json).

## Reproduce the run

For a quick review with Node.js 22, Z3 and Yosys with ABC on PATH, run
`node ev.js demo --replay`. No PDK or HDL simulator is required. This
[command](replay.js) regenerates the program, reruns the SPI and translation
proofs, checks both saved traces against the controller, and asks ABC to
solve the [archived gate comparison](gates/joint.aig). It checks the hashes
of the current RTL and archived inputs. It trusts the recorded construction
of the comparison. Use `node ev.js demo --routed --check` for a fresh build
including the core and loader proofs, routed gate proof and both simulations.

For the full build, also put Icarus Verilog with vvp on PATH.
Use the OSS CAD Suite pair on Windows or Tiny Tapeout's Icarus 13 on Linux.
Run these commands at the repository root.

```sh
node formal/chain/gates/fetch.js
node ev.js demo --routed
```

The first command fetches and checks three [IHP cell files](gates). Skip it
when the pinned files are already in `../pdk`, the local cache, or a PDK
installation selected with `--cells DIR`. The second command runs offline.
No board or serial connection is needed. Every stage must pass. The last
line gives the path of a standalone HTML file in a fresh `out/chain/run-*`
directory. Use `--json` for the result and its directory on stdout.

## What is being checked?

| Stage | Input and result | Evidence in the run directory |
|---|---|---|
| 1. Specify | [Eight-bit mode 0 contract](spi-target.json) with a dedicated link, MSB first, four fixed pins and bounded clock widths. [Generate](spec.js) plain EasyVerify source. | `contract.json`, `program.ev` |
| 2. Prove source | [Independent wire specification and source interpreter](spi) check all 65,536 ordered byte pairs, independently variable timing, 17 missing transitions and eight early deselections. Each case requires two timing witnesses and no counterexample. | `protocol/spi.smt2`, `protocol/spi.answers` |
| 3. Check optimization | Expand 54 instructions and compact to 18 words, 72 bytes. The [translation checker](../translation) independently reads the source and binary. All 54 graph intervals pass. | `program.bin`, `program.hex`, `program.lst`, `translation/proof.smt2` |
| 4. Prove execution | Prove core refinement for 53 register bits and all 2,048 RAM bits, then prove the ordinary single-lane loader and check this launch. Exercise the unmodified wrapper through the [external controller](bench/controller.js). | `translation/core-*`, `translation/port-*`, `translation/load.log`, `rtl/trace.csv` |
| 5. Check gates | [Prove the full wrapper](gates) against the frozen IHP CMOS5L netlist. Check the clock and reset trees. Repeat the same byte pushes, launches and wire inputs. Compare every public data, control and enable sample. | `gates/netlist.v`, `gates/paths.json`, `gates/joint.aig`, `gates/proof.log`, `cells/trace.csv` |

The source proof starts at a clean launch with synchronized inputs.
[Its assumptions](spi/README.md) include a stable MOSI bit across each
low/high pair. The core and loader proofs connect the byte image to the
clocked RTL. The [pin replay](bench) includes the wrapper synchronizers.
The runner requires the set of observed scenarios to equal the proved set.
It loads once and runs 51 transactions. Each of the 25 faults is followed
immediately by a successful exchange with the same image. During an early
deselection, CS and SCLK rise together with MOSI stable through the sample.

In the recorded run, the RTL and frozen routed recordings have the
same SHA-256 over 15,133 clocks. Independently, the gate proof compares
all 6,269 next-state bits and 24 public output bits on arbitrary inputs
from corresponding states. All 6,269 clock inputs follow the chip clock and
each asynchronous reset remains inactive. This digital result assumes one
clock. See [timing](../../timing) for separate post-layout measurements.

## Four ways to break it

1. **Wrong source.** Sample P2, chip select, in place of P3, MOSI. Translation
   of this separately generated bad program passes. Z3 finds an incorrect
   received byte and an independent RTL run reads zero for `0x96`.
2. **Wrong binary.** Clear bit 18 of word 6, disabling the first P3 sample.
   The binary remains legal. The solver exhibits a register discrepancy.
   A separate simulation loads that damaged image through the same gate
   netlist and gets `0x16` at clock 731. For custom images the runner picks
   a sample that affects the first exchange.
3. **Wrong observation.** Flip MISO in a copy of the gate recording on the
   first rising edge. The comparator must identify the precise cycle and
   signal. The recorded netlist and original outputs are unchanged.
4. **Stuck register.** In the gate proof, hold the D input of lane B's
   low RX bit at zero. The witness starts with lane B idle and RX equal
   to one. The unmodified implementation preserves this bit. The changed
   transition loses it. This checks a part of the chip outside the SPI run.

The [controls](controls.js) require the expected discrepancy at each level.
An unavailable solver, compile error or missing model fails the run.
Examine `controls/` for the witnesses and the two extra simulations.
For example, replay `z3 -smt2 controls/missing-sample/counterexample.smt2`
from the output directory. The translation model is a local invariant
counterexample. The gate readback is a separate execution from reset.

## Try other inputs

```sh
node ev.js demo --contract formal/chain/spi-target.json
node ev.js demo --source protocols/target/spi-target-mode0.ev
node ev.js demo --contract contract.json --source program.ev --image program.bin
```

Use the last command for the three downloaded files. A supplied image is
checked as given. Without one, EasyVerify runs the optimizer. Only this SPI
target profile is supported. The JSON fields must match the example.
Try changing `stallLimit` from 256 to 128. The shorter firmware deadline
reduces the 17 stalled cases by 2,176 clocks in total.

- Use a positive integer clock up to 60 MHz. The pin bench rounds the
  half period to the nearest picosecond.
- Minimum idle is 8–128 target clocks, with a maximum up to 65,536.
  Low and high widths use the same inclusive 8–256 range of allowed bounds.
  The deselection tail permits 6–256 clocks.
- Every upper bound must cover its lower bound. The stall limit must cover
  the longest half period and tail, up to 4,096 clocks.

The `--routed` option uses the [compressed netlist](gates/tt_um_easyverify.v.gz)
from the `tt_submission` artifact of [GDS run 51735538056](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056).
The [hosted check](../../.github/workflows/firmware-gates.yaml) also compares
the source and configuration files with the layout artifact.

The [routed SPI run](https://github.com/EthanFeld/EasyVerify/actions/runs/52377038678/job/162007603914)
matched the RTL on all 15,133 clocks across 51 transactions. Each of the 25
faults was followed by a successful exchange. The run also caught a wrong
source pin, a missing firmware sample and an altered trace. That original
run tested specific pin sequences. The current runner also proves the complete
one-step comparison. To use the original artifact directly, run

```sh
node ev.js demo --netlist routed/tt_submission/tt_um_easyverify.v --cells /path/to/libs.ref --netlist-sha256 d4636fefdc2eca9784ebc6446fbbf5dce523c61cdb9404ddc7c0aa05522ece05
```

A mismatched digest stops the run. The netlist is labeled `routed` only
for the known digest. Other user-supplied structural netlists are labeled
`external` and receive only pin replay. Omit `--routed` and `--netlist` for
a fresh local synthesis and proof labeled `mapped`.

## Audit and update

`report.json` binds the source, binary, RTL, cells, netlist, stimulus and
both public traces by digest. `SHA256SUMS` covers the run files except
compiled simulator executables and the manifest itself. A failed run leaves
`failure.json` with the failing stage and any available counterexample.

```sh
node formal/chain/spi/test.js
node formal/chain/bench/test.js
node formal/chain/gates/test.js
node formal/chain/test.js
node ev.js demo --replay
node ev.js demo --check
node ev.js demo --routed --check
```

The last command reruns the full demonstration and compares portable
results with the recorded experiment. Solvers can choose different witnesses.
The original run's provenance stays attached to its page. To intentionally
replace the reference after a new default-contract routed run, use
`node formal/chain/viewer.js out/chain/run-EXAMPLE` with the actual run
directory. Then rerun the tests.
