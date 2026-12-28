# The I²C target takes one clock too long

Save the [offline walkthrough](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/formal/i2c/index.html)
and open it in a browser. It contains the public RTL observations.

An EasyVerify controller reads an address selected at RUN. The target
listens on the open-drain pins, decides whether to acknowledge, stretches
SCL and returns one byte. Try the two reads at the end of the run. With
5,997 extra clocks on the first data bit, the controller can still read
the whole byte. At 5,998 the wire rises **before** the timeout, yet the
controller faults. Its input synchronizer has not delivered that edge
to the execution engine. The next RUN succeeds without reloading.

## Reproduce

From the repository root with Node.js 22, Z3, Yosys, Icarus Verilog and
vvp on PATH, run

```sh
node formal/i2c
```

The runner prints a fresh directory under `out/i2c-proof/`. Open
`index.html` in a browser and switch between **Last safe edge**,
**One clock late** and **Next RUN**. Choose any of the 68 transactions
to inspect its physical SCL edges and SDA bits. See also
`report.json`, the source and exact little-endian image, the Z3 files
in `protocol/`, the three counterexamples in `controls/`, translation
and RTL proofs in `translation/` and every clock in `rtl/trace.csv`.
The program is the existing [400 kHz controller](../../protocols/i2c/read-400.ev).
One load of 38 words serves all 68 transactions.
Run `node formal/i2c/test.js` for a quick check of the saved walkthrough.
Append the fresh run directory to that command to compare the saved page
with the new measurements and check rejection of an altered SCL observation.

For an additional CMOS5L replay use the [same cell files and Icarus
versions as the SPI experiment](../chain/gates). With a local cell
installation, `node formal/i2c --mapped` synthesizes a fresh netlist.
Use `node formal/i2c --routed` to replay against the archived final
netlist. Run `node ev.js demo --routed --check` for the separate
[chip-wide equivalence proof](../chain/gates).
For the [frozen layout](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056),
use the matching PDK and the netlist in its `tt_submission` artifact.

```sh
node formal/i2c --netlist routed/tt_submission/tt_um_easyverify.v --cells /path/to/libs.ref
```

The runner checks the frozen netlist digest and the two standard-cell
model hashes, then independently exercises the same target against the
gates. The whole normalized gate recording in `cells/trace.csv` must have
the same SHA-256 as the RTL recording. Every row is also checked against
the pin contract.

## What Z3 checks

[The checker](proof.js) reads the expanded source via the independent
[grammar](../translation/reader.js). Its contract is a single read at
60 MHz on SDA P0 and SCL P1. The seven-bit address ranges from 0x08
through 0x77. The target's byte ranges from 0x00 through 0xFF. The
direction bit is one. The 19 SCL releases on a successful path each
have their own integer stretch from 0 through 5,997 clocks. A NACK
takes the shorter path to STOP.

For this profile the checker requires one source STEP per specified
constant-drive interval. It interprets the data, open-drain mask,
rotation, branch and receive operations. The obligations cover the
drive at each interval, its exact duration, the validity of the
proposed WAIT outcomes, the sampling window, received prefix, terminal
clock, fault status and release. Equality at every interval boundary
covers the intervening holds. An unsupported source shape fails the
check even if a different program could implement the same protocol.

| Path family | Cases | Required behavior |
|---|---:|---|
| Free bus, ACK | 1 | Send address and read bit, receive eight bits, NACK the last byte and STOP |
| Free bus, target NACK | 1 | Skip data, STOP, wait for bus-free time and signal fault |
| Initial static SCL or SDA low | 2 | Wait for the selected line, fault without driving the bus |
| Timeout on an ACK path | 19 | Release both lines at the deadline and retain the received prefix |
| Timeout on a NACK path | 10 | Check each release through the shorter STOP path |

Before each search for a discrepancy, two positive witnesses establish
that the timing constraints are satisfiable at their extremes. The
timeout path accepts an unbounded integer delay of at least 5,998 ticks.
A line that remains low forever gives the same prefix through expiry.
Paths that fail before reaching the ACK phase appear in both target
modes. The 33 cases count paths, not different protocols.

The synchronized view of each physical rise arrives three ticks after
the controller's registered release plus the external stretch. The
first WAIT tick is one after release. Its inclusive 6,000th tick is
therefore at release + 6,000. A data STEP samples one tick after a hit.
The target changes SDA 24 ticks into SCL low and holds the bit through
the high interval. The tests assume ideal open-drain resolution, an
idle or statically busy bus at launch, one controller, no competing
drivers and ordinary synchronized digital sampling.

The [translation certificate](../translation) checks the same expanded
source against the exact 152 bytes produced by the I²C linker. It also
runs the core and single-lane loader proofs and exercises a real launch.
Three source changes must yield solver witnesses. They sample SCL as
data, shorten the address WAIT by one tick or remove a TX rotation.
To inspect an individual failure, run `z3 -smt2 counterexample.smt2`
inside one of the control directories.

## What the pin bench checks

[The target](pins.sv) sees only wrapper pins. It reconstructs the
address from physical SCL rises and pulls SDA low for an ACK only
when it has heard its address and is willing to answer. It begins
stretching during low SCL and counts from the controller's release.
[The monitor](bench.js) independently checks the loader, host echo,
pad values and enables, resolved bus, status and RX on every run.
It also passes the observed wires through the existing [edge-level
decoder](../../protocols/i2c/peer.js) except for the one late-rise case,
where the decoder's stuck-low assumption does not apply. That case
requires a physical high during the last three samples and no received
bit.

All 33 path classes appear in the public-pin test. The 33 faulted RUNs
each have a successful successor with the same loaded image. The peer
releases the bus before retry. This demonstrates reuse after a fault
when the external problem clears. It does not implement bus clearing,
multi-controller arbitration or analog timing. The formal model begins
at a clean launch. Repeated launches and the physical pad feedback are
checked by functional simulation, with no annotated propagation delays.
