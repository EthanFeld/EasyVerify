# Can we trust a smaller protocol program?

**Ethan Feldman · EasyVerify · Jane Street Protocol Emulator ASIC Competition**

A low-speed USB host needs 194 instructions to ask for a particular byte,
check the answer and acknowledge it. The chip stores 64. Dropping one wait
can make the program fit and still leave it wrong for the next device.
EasyVerify instead searches for a smaller implementation and compares
the two programs before either can reach the chip.

The [host fits in exactly 64 words](../protocols/usb). The corresponding
device fits in 59. Two copies of the same design exchange an IN token, a
DATA0 packet containing FF and an ACK. The data forces two stuffed bits.
A second pair demonstrates a device returning NAK. Both directions run
with separate clocks. Errors have a visible consequence. An incorrect
request silences the device, and a corrupted reply suppresses ACK.

## What changes on the chip

There are four operations. STEP holds a drive pattern for a programmed
duration and can sample a pin or rotate data. WAIT compares a pin on each
clock until a deadline. BRANCH selects a path from a live input. HALT
finishes a transaction or advances to the next data row. None knows about
packets, bit stuffing or serial ports.

The two engines can own two pins apiece. One can instead use all four.
Each has 64 writable instructions, 64 TX bytes and 64 RX bytes. A common
clock and launch edge make the relative timing observable. Local counters
let one program keep moving while another waits or faults. The 2,048
bits of payload memory allow the host to leave the interface alone during
a burst. [Pin interface](../rtl/README.md) · [Instruction set](../DESIGN.md)

### Can it react to information the host has never seen?

[The UART bridge](../protocols/bridge) begins forwarding an 8N1 frame
33 clocks after its incoming start bit. The first data bit has yet to
arrive. A branch on each received bit chooses what to drive. Both paths
take the same time, so a long run of zeroes and a rapidly alternating
byte incur the same 550 ns delay. An instruction can select a different
mask bit as the transmit register rotates.

One launch can transform two simultaneous streams, 64 bytes each. The
interpreter checks all 256 inputs against all 256 mask values for each
of four images. The two-lane RTL test exercises 1,024 good frames plus
framing and timeout failures. This is a cut-through bridge. A late error
cannot recall a bit that has left the pin. There is no general ALU or
refill while running.

## Why compaction needs its own checker

Imagine two instructions driving the same low level. Moving a rotation
between them could expose a repeating loop. Merging the intervals can
also silently discard a receive sample. A viewer showing only output
voltage would miss the second error.

The compiler labels the eight original TX bits individually. Within
each basic block it considers different sites for rotations, equivalent
constant intervals and loops of up to eight instructions. A loop may
shift the data on each trip. Consequently its second trip can emit a
different byte pattern. The optimizer searches over both source position
and register orientation.

A separate validator expands each candidate's loops and records
drive values, direction, sample times, wait conditions and deadlines,
outgoing register order and branch destinations. It compares these
records with the original one block at a time. Matching records preserve
the visible digital behavior for any synchronized inputs under the
[instruction model](../DESIGN.md#what-equivalence-covers). This checks
each translation. It cannot tell whether the original specification
itself is correct. The compiler and validator share a block parser.

| Experiment | Observation | Why it matters |
|---|---|---|
| [Reed](../demo/proof) | 151 expanded words, 97 with the earlier search, 9 with compaction | The same trace becomes loadable |
| [Vela](verification.md) | Changing one bit passes four examples. A hidden input separates the traces at clock 29 | Waiting for the wrong pin can appear correct |
| [1-Wire](../challenge#a-missed-error-worth-keeping) | Shortening a loop changes no measured pin on a 500 µs reset | The symbolic check still rejects it. A shorter reset exposes a spurious presence pulse |
| [Held-out compiler cases](../trial/REPORT.md) | 244 of 244 fit the store, up from 184. Three miss tighter targets | These are generated compiler tasks, distinct from the wire trials |

## Freeze the gates, then choose the next jobs

We published a [pool and pass conditions](../challenge/PLAN.md) after
routing the chip. GitHub then assigned a workflow run number that selected
12 of the 16 tasks. Source checks cover the hardware, configuration and
compiler components. Every selected task has a result.

All twelve passed at the wrapper pins over **216,135 execution clocks**
for the nominal runs. Five expanded programs were too large to load.
The largest packed image uses 36 words. The peer fixtures also detected
twelve intentionally damaged loads, one per task. The scope includes
single transactions, a line code and device emulations. The pool was
chosen by the project and the pass rate applies only to those tests.
[Draw, source, limits and reproduction](../challenge)

The 10 Mbit/s test generates 256 Manchester bits of a frame prefix from
host-encoded half bits. The USB experiments recognize particular packets
and compute CRCs and stuffing when building firmware. They do not implement
enumeration or a general packet receiver. The two USB pairs passed at
five clock ratios. Another 408 trials injected corrupted symbols or valid
tokens for the wrong request.

**How dependent is that demonstration on the address?** The
[compile survey](../protocols/usb/survey) changes the address and endpoint
over 1,905 combinations. For NAK, both images fit in 1,655 cases. With
DATA0 FF and ACK, both fit in only 110. Each transaction needs its own
pair of images. The payload, stuffing and token pattern all affect the
space cost. This is a capacity test, separate from the two wire tests.

## Evidence at each boundary

| Question | Evidence |
|---|---|
| Can one broken peer disrupt the other lane? | [A bad UART stop leaves 512 LED bits on schedule](../protocols/burst). The first 13 good receive bytes survive. |
| Do the digital rules match the implementation? | [Formal transition checks](../formal), independent pin monitors and [RTL regressions](verification.md) |
| Is the physical design feasible? | [GDS, precheck and gate test](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056) on the frozen revision. 65.787% utilization, worst setup +4.156 ns and hold +0.085 ns. One fanout warning remains. |
| Do gates behave like RTL? | [Functional comparisons](https://github.com/EthanFeld/EasyVerify/tree/layout-audit) plus [33,399 matching clocks across three corners](../timing). The delay adapter folds conditional paths and omits 24 top-level wire segments. Static timing analysis covers setup and hold. |
| Did the fault checks work on a board? | [Tang Nano 20K capture](../fpga/tang20k) at 60 MHz. The sequencer advanced by 62,116 checks between the first and last samples. All 32 polls matched the clean exchange, rejected request and withheld ACK. Both peers share an internal digital bus. |

## Reproduce the main results

Use Node.js 22, Icarus Verilog and VVP on PATH. No npm install is needed.

```sh
node demo/proof/build.js --check
node challenge/run.js --emit
node protocols/usb/test.js
node protocols/bridge/test.js
node fpga/tang20k/check.js
node fpga/tang20k/sim.js
```

[Verification, AI assistance and limitations](verification.md) ·
[Sign-off and reproducibility checklist](competition.md) ·
[Data sheet](info.md) · [Apache 2.0](../LICENSE)
