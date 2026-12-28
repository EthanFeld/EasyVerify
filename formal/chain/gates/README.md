# Replaying the chip through CMOS5L gates

The [SPI replay](../) uses the same public pins and firmware for RTL and
standard-cell simulation. These runs check functional behavior without
annotated delays. See [timing](../../../timing/) for the separate delay
experiments.

## Proving the local mapping

The [equivalence checker](equivalence.js) compares the two execution
engines, program stores, burst stores, host loader and pad logic together.
The theorem is a one-step invariant. For corresponding states and **any**
two-state inputs, the 24 outputs agree and the next states correspond
again. Repeated application covers any number of clock edges. This result
uses the locally synthesized netlist, including the actual bytes passed
to the pin bench. Supplied netlists get simulation only.

1. Yosys flattens the original RTL and lowers its memories to flops.
   It reads the structural Verilog separately. The checker requires
   rising-edge flops on the common clock, with each mapped cell's
   active-low asynchronous reset tied high. It checks the pinned
   Liberty file and uses its combinational functions.
2. At each storage bit, the checker makes Q an input and D an output.
   [The recorded run](../results.json) has 6,389 RTL bits and 6,269
   mapped bits. Names suggest the pairing. Synthesis dropped 132 bits
   for the unused upper outputs of lane B and their program fields.
   Those RTL values remain free inputs. If they affect any compared
   output or next-state bit, the proof fails.
3. In this build, 12 extra mapped flops replicate the two RAM address
   registers. The correspondence identifies them with their lane's PC.
   Each replica has its own next-state check. When reset is asserted,
   their current values can be independent. The relation still assumes
   corresponding storage on the two sides, including unreset RAM. It
   does not compare two independently randomized power-up images.
4. The generated `joint.v` ORs all public and next-state differences.
   The comparison has no state, input restrictions or SPI assumptions.
   The driver requires a single-output, zero-latch AIG and an explicit
   UNSAT verdict from ABC. The fixed input values in the separate
   Yosys SAT command apply only to the stuck-bit control. That control
   must exhibit a mismatch while the original transition matches.

Inspect `gates/registers.json`, `joint.v`, `equivalence.ys`, `stuck.json`
and `proof.log` in a full run. The quick path checks the saved AIG's
SHA-256 and solves it again. To replay just this last solver step from
the repository root, run

```sh
yosys-abc -s -c "read_aiger formal/chain/gates/joint.aig; print_stats; iprove"
```

The trusted pieces include the correspondence and comparison generator,
Yosys, the Liberty functions and ABC. Neither the proof nor functional
simulation models clock skew, delays, metastability or analog pads.

## Local synthesis

From the repository root, use Node.js 22, Yosys with ABC and Icarus Verilog
14 (or Tiny Tapeout's Icarus 13). Keep `iverilog` and `vvp` from the same
installation on PATH. Icarus 12 can leave delayed flip-flop inputs undriven,
causing unknown outputs during reset.

```sh
node formal/chain/gates/fetch.js
node formal/chain/gates/test.js
```

The first command downloads two Verilog models and a typical-corner Liberty
library from [IHP's pinned revision](https://github.com/IHP-GmbH/IHP-Open-PDK/tree/e73adb4045731ddec21634146d536380057f6a26/ihp-sg13cmos5l/libs.ref/sg13cmos5l_stdcell).
It checks SHA-256 before writing each file to `out/chain-pdk` and rechecks
existing files on reuse. The second command tests the downloader offline
with those inputs, including rejection of changed files and invalid netlists.

An existing PDK works offline. Set `CELLS` to the `libs.ref`,
`sg13cmos5l_stdcell` or `verilog` directory. Otherwise the search order is
`out/chain-pdk`, `../pdk`, then `$PDK_ROOT/ihp-sg13cmos5l/libs.ref`.
The offline downloader test requires the exact pinned files.

The default `mapped` run synthesizes both source files in `src/` using the
[local mapping recipe](../../../test/map.js). The 16,666 ps constraint guides
ABC. Cell count and area describe the pre-layout design. Different tool
versions may yield different netlists.

## Existing netlist

Set `FINAL` to the OpenROAD `final` directory containing
`nl/tt_um_easyverify.nl.v`. Use the matching PDK's `CELLS` path.
The JavaScript entry point `prepare(dir,{netlist,cells,netlistSha256})`
also accepts explicit paths and an optional required digest. A missing
or mismatched supplied file stops replay.

Only the [published final netlist digest](../../../timing/README.md)
receives the label `routed`. Other supplied structural netlists receive
`external`. Even a matching digest identifies only the netlist. Match the
layout run's source files and PDK separately. The returned metadata records
input SHA-256 values and identifies the pinned standard-cell revision when
the model bytes match.
