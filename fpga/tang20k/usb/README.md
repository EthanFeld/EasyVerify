# USB control transfers on the Tang Nano 20K

The physical board returned **54 replies and 59 silent intervals** for
113 scripted host packets. Every recorded bit, endpoint state and timing
field matched RTL. The host and USB wires were **inside the FPGA**. COM6
carried the command and the observations. A PC has yet to enumerate this
design on a USB port. The [separate GPIO build](external) passed digital
pad tests and routing. It was never loaded during this run.

## Which component does the work?

| Component | Responsibility |
|---|---|
| EasyVerify RX | A [58-word program](../../../protocols/usb/live) samples the pair, decodes NRZI and marks stuffed bits invalid. |
| EasyVerify TX | A 62-word program requests unencoded bits and chooses line polarity, stuff transitions and end of packet. |
| [Link adapter](link.sv) | Loads both unmodified ASIC wrappers through public ports. Detects packet start and prolonged reset, assembles bytes, checks SYNC and enforces turnaround. |
| [FPGA control endpoint](control.md) | Recognizes tokens, computes CRCs, holds descriptors, answers requests, handles toggles and commits changes on ACK. This logic is outside the tapeout. |
| [Host and observer](bench.sv) | Replays stimulus only. Checks ownership, cell width and end of packet. Records every D+ bit in a reply and any protocol errors. |

Only one low-speed endpoint is implemented. Both codecs use 60 MHz,
40 clocks per bit. No phase tracking, cable delays, real host scheduling,
USB driver or electrical conformance was tested. This is a fast functional
sequence. The script omits periodic keep-alives and some host recovery
delays. Packet boundaries and the specific idle intervals are in the bench.

## Inspect the experiment

The host reads the first eight bytes of the device descriptor. It assigns
address 37 and deliberately withholds ACK. The response repeats at address
zero and the device changes address only after the retry succeeds. The host
checks silence for the old address, an incorrect endpoint, a damaged PID,
bad token and data CRCs, and a missing stuff transition. It reads the full
device and configuration descriptors, language and product strings, sets
configuration 1, checks STALL and recovery, then sends four read-only
vendor requests. Each returns a 16-bit value and its complement.

The [capture](EVU-20261226204241851.json) contains a ping, a start command
and 113 indexed observations. In 54 replies, [check.js](check.js) independently
decoded **2,121** cells including SYNC and stuffed bits, excluding EOP. The
first driven K occurred 66 to 77 clocks after the host finished its J cell.
These numbers exclude UART traffic. A separate [packet test](tb_control.sv)
exercises 256 challenge values among 1,695 incoming packets.

## Reproduce

From the root, use Node 22. The first command is offline. The second
and third also require Icarus Verilog with vvp on PATH.

```sh
node fpga/tang20k/usb/check.js
node fpga/tang20k/usb/sim.js --reference
node fpga/tang20k/usb/external/sim.js
```

The reference replay regenerates both codec images and the host stimuli,
checks the [build fingerprints](run.json), runs the packet tests and
compares all 160 bits of each hardware observation with the simulated
bench. The simulated UART is bypassed here. The saved frames include
the real UART signature, echo and checksum.

On Windows run `./fpga/tang20k/usb/build.ps1 -Tag myusb` for a new build.
Select SRAM Program for the GW2AR-18C and load
`out/tang-usb/myusb/impl/pnr/usb.fs`. Use [capture.html](capture.html)
in a Web Serial browser. Choose the board debugger's UART interface B,
ping, start, save and disconnect. Supply the saved path to check.js to
audit a new run. This image needs only the ordinary programming cable.
The board PLL met 60 MHz in Gowin with a generic-routing warning on the
27 MHz input. The digital bench used volatile SRAM only.

### Capture format

An FF command launches the experiment once. Commands 00 through 70
read results. Each 26-byte reply contains EVU, the command echo, ready
and busy flags, 20 little-endian observation bytes and a trailing XOR
to zero. The 160-bit record contains D+ samples at bits 0 through 127
(earliest first), zero at 128, count at 129 through 135, turnaround at
136 through 144 (400 means silent), monitor errors at 145 through 149,
TX fault at 150, RX framing success at 151, address at 152 through 158
and configuration at 159.
