# From a physical UART byte to eight checked decisions

**The Tang Nano 20K answered all 256 inputs correctly.** A deliberately
late group then caused a timeout. The next request returned the right
answer at sequence zero. The [raw capture](EVB-20261226185656490.json)
contains the ping, 256 ordered requests, rejection and recovery, including
all 2,590 reply bytes.

On this board the USB debugger's FTDI chip acts as the external UART peer.
The FPGA has **16 instances** of the [tapeout wrapper](../../../src).
Fourteen run the readiness protocol. A [six-word program](rx.ev) samples
the real RX pin and checks the start and stop bits. A [four-word program](tx.ev)
drives the TX pin with a start bit, eight data bits and a stop bit. A small
[board controller](board.sv) starts the listener on an edge, reverses the
sample order, loads the group inputs and assembles replies. All instances
use the same 27 MHz board clock. No custom peripheral pins are required.

## What the board computes

Treat one input byte as eight readiness votes. Each group of four needs
one ready member. Seven chips implement the OR tree and broadcast within
each group. The two completed group vectors reach a common AND through
tagged [mailboxes](../../../cluster/fabric). The board feeds eight right
rotations of the input to test all circular group boundaries. Bit zero
of the output corresponds to the original split. For example, input
`03` has adjacent votes. Only shifts one and five split them across
groups, so the reply is `22`.

The 256 challenges exercise all vote assignments. Their eight rotations
give 2,048 decisions with repetition, including 1,800 approvals and 248
denials. Every normal measurement reported 366 board cycles (13.56 µs)
from row feeding to result capture. This excludes firmware boot, the
external UART and the reply. The 256-request sweep took 4.343 seconds
including Chrome and the serial adapter, with a 16.9 ms median round trip.

| Request | Raw reply in hex | Interpretation |
|---|---|---|
| `5a` ping | `45 56 42 00 5a ff 6e 01 ac 37` | Sequence zero, all eight approved |
| `ff` at sweep end | `45 56 42 00 ff ff 6e 01 ac 92` | Eight-bit sequence wrapped |
| Immediate second `ff` | `45 56 42 ff ff 00 8f 01 e1 3e` | No result, deadline at 399 counted cycles |
| `03` after reset | `45 56 42 00 03 22 6e 01 ac b3` | Sequence restarts, correct output |

Each response contains ASCII EVB, tag, input, decisions, a little-endian
16-bit cycle counter, status and a bytewise XOR checksum. Status AC is
success. The second FF in a pair intentionally withholds group 1's input
for up to 500 cycles. The other group publishes first. The consumer
expires the 32-edge arrival budget, withholds any valid output and
reports E1. The controller resets both trees, mailboxes and the join
while the UART programs remain loaded. E2 marks other fabric failures,
E3 a controller watchdog expiry. Wait for the entire reply before sending
the next byte. The UART testbench also injects a bad stop bit.

## Reproduce

Run the following at the repository root using Node 22. The first check
decodes all recorded packets against an independent indexed-bit model,
rechecks the raw digest and rejects four checksum-preserving mutations.
The second regenerates both ROMs, verifies the design input hashes and
simulates RX, the full cluster and all ten TX bytes with Icarus and VVP.

```sh
node fpga/tang20k/cluster/check.js
node fpga/tang20k/cluster/sim.js --reference
```

To build another image on Windows with Gowin V1.9.11.03 Education, use
a new tag. This script only simulates, builds and checks the reports.

```powershell
.\fpga\tang20k\cluster\build.ps1 -Tag newrun
```

1. Confirm GW2AR-LV18QN88C8/I7 revision C and the [constraints](../board.cst)
   for clock pin 4 and RX/TX pins 70/69. Inspect timing and resources.
2. In Gowin Programmer scan the connected board and select GW2AR-18C.
   Load `out/tang-cluster/newrun/impl/pnr/cluster.fs` with SRAM Program.
   This volatile load is lost on power-off.
3. Open [capture.html](capture.html) locally in Chrome. Choose Connect +
   ping, select USB Debugger interface B, run the sweep, save the JSON
   and disconnect. Use `node fpga/tang20k/cluster/check.js path/to/capture.json`
   for another capture. The shipped reference applies to the depth-two EVB
   design and its exact timing.

## Hardware record and boundaries

The [run record](run.json) identifies the sources, bitstream and GUI
programming report. Build evb01 used 8,649 of 20,736 logic units, 2,817
registers and 30 of 46 BSRAM blocks. The timing model estimated 70.330 MHz
maximum with +22.818 ns setup and +0.076 ns hold slack at 27 MHz.
A second build, evb02, reproduced the binary byte for byte. The only
difference between the two text bitstreams was the creation timestamp.
Warning PR1014 flags generic clock input routing. The GUI reported
Finished in 5.42 seconds on USB Debugger A, channel 0 at 2.5 MHz. Chrome
opened interface B on COM6 at 115200 8N1.

The external connection is UART. All tree wires and monitors are internal
to one FPGA. Firmware images are loaded by a board ROM using the public
chip interface. Only application data changes during this run. This is a
physical test of the shared-clock design, separate from the [six-chip
independent-clock proof](../../../cluster/fabric/endtoend), USB signaling
and the fabrication of a single ASIC.
