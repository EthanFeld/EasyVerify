# Four senders share a wire on the Tang Nano 20K

**All 256 physical requests passed.** At the last fault setting all four
raw permission inputs were inverted at their ordinary sample tick. In
each of those 64 cases the raw readings claimed at least three owners.
The actual transmitters still sent the correct byte or stayed silent.
[Interactive replay](../../../demo/grants) · [Recorded bytes](EVG-20261226192558127.json) · [Build and programming record](run.json)

The [board design](board.sv) instantiates ten unmodified EasyVerify
wrappers on one FPGA. Two exchange requests and replies with the board's
FTDI adapter through the physical UART pins. The [internal network](network.sv)
uses three arbitration nodes, four sensor nodes with paired engines and a
separate receiver. The sensor data and one-clock inversions are generated
on the FPGA. The four senders share an internal digital UART line with
individual enable monitors. The line is a logical AND of released-high
outputs. The monitor also checks for collisions between equal bit values.

## A packet to inspect

Sending FF produced `45 56 47 00 ff 78 3b 01 75 01 00 9d`. All four
sensors requested the slot. Priority 3 selected sensor 3. The injected
fault made the raw RX mask 7. The transmitter mask 8 shows that only
sensor 3 drove. The listener recovered 3B, the expected value of FF
XOR C4. The [firmware](../../../cluster/route/bus/noise.md) makes this
decision locally from three samples without host intervention.

| Input bits | Meaning |
|---|---|
| 3..0 | One request per sensor. Bit zero is sensor 0. |
| 5..4 | Priority p. The requesting sensor with smallest unsigned index XOR p wins. |
| 7..6 | 0 leaves the four links alone. 1, 2 or 3 invert the final grant at synchronized tick 29, 30 or 31 respectively. |

Sensor i offers the input byte XOR (49 times (i+1)). The 12-byte reply
contains EVG, an eight-bit sequence, the input, raw and observed masks
in the high and low nibbles, the decoded byte, framing flags, the
little-endian elapsed count, an error byte and a bytewise XOR checksum.
Flags 1 indicate start low and stop high, while 3 means idle. Error bits
from least significant to most significant indicate command failure,
bad execution status, tree drive violation, UART contention, mistimed
or changing owner, wrong completion count, invalid raw RX or bad flags.

## Results and timing

- A 5A ping succeeded. The sweep then sent 00 through FF in order.
  The checker inspected both masks, the payload and framing on every reply.
  Each sensor sent 60 frames. There were 16 idle slots and no monitor errors.
- The 256 inputs cross 16 request masks, four priorities and four fault
  settings. The 192 faulted slots each perturb four links. Only the last
  64 faulted slots coincide with the single raw sample on lane A.
- The counter reported 373 clocks (13.815 µs at 27 MHz) per transaction,
  including staging, arbitration, internal UART and readback. It counts
  the start edge. The internal slot is 334 clocks with 30 per UART bit,
  or 900 kbaud on this board. Boot and the external serial round trip
  are separate. The whole sweep took 4.338 s with a 16.9 ms median
  round trip including Chrome and the adapter.
- Build evg02 used 8,188 of 20,736 logic units, 2,238 registers and 18
  of 46 BSRAM blocks. Timing passed at 27 MHz with +21.104 ns setup and
  +0.077 ns hold slack. The estimated Fmax was 62.762 MHz. PR1014
  warns about generic routing of the clock input.

The host supplies a phase and launches one slot per request. The
[autonomous 64-row run](../../../cluster/route/bus) and
[weighted calendar](../../../cluster/route/rtl.md) are separate RTL
tests. No electrical faults were introduced. This test covers synchronous
digital errors at the last hop.

## Reproduce

From the repository root, use Node 22. The second command also requires
Icarus and VVP. It checks the design hashes before simulating both
external UART pins, all ten wrappers and injection timing for five cases.
It then [replays](replay.sv) all 257 captured commands through the
eight-wrapper network. The test compares the raw grant, owner, received
byte, framing, cycle count and monitor byte directly with the saved packets.

```sh
node fpga/tang20k/grant/check.js
node fpga/tang20k/grant/sim.js --reference
```

The checker verifies the stored capture digest, every reply and seven
deliberately wrong packets whose checksums have been recalculated.
Pass a different capture path to check another run.

For a new build on Windows with Gowin V1.9.11.03 Education, use a fresh
tag. The script simulates, builds and checks the reports.

```powershell
.\fpga\tang20k\grant\build.ps1 -Tag newrun
```

Check the revision C GW2AR-LV18QN88C8/I7 target, 27 MHz clock and
[board constraints](../board.cst). The output is
`out/tang-grant/newrun/impl/pnr/grant.fs`. Use SRAM Program in Gowin
Programmer with GW2AR-18C. Open [capture.html](capture.html) locally in
Chrome, connect the USB Debugger B UART interface and wait for the ping.
Run all 256, save the JSON and disconnect. SRAM contents disappear on
power loss. The captured run used USB Debugger A at 2.5 MHz for JTAG and
COM6 at 115200 8N1 for UART.
