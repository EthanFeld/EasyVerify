# Live USB bit stuffing and decoding in firmware

Change the address, endpoint, payload or length without reloading any
instruction memory. The same 62-word program converts an unencoded stream
to low-speed USB symbols. A second program recovers the stream and
checks mandatory stuff transitions. Both run on [unchanged
EasyVerify chips](../../../src).

The [fixed IN exchange](..) compiles a particular conversation into a
pair of programs. Here the host supplies raw packet bits, including PID
and CRC. It leaves every line transition and stuffing decision to the
running firmware. The cost is a synchronous stream interface on the two
remaining pins of each codec chip.

The [streaming CRC experiment](../../stream) replaces this raw feeder
with a framer and a distributed CRC register. It reuses these exact
serializer and listener programs and checks the received CRC in firmware.

## A packet on the wire

Consider DATA0 with one payload byte, FF. After the PID, four more ones
bring the run to six. The serializer stops requesting data for one cell,
then forces a polarity change while requesting the next input. The
receiver marks that extra cell invalid. A second stuff transition occurs
in the CRC. In the [testbench](tb_live.sv), suppressing the first of the
two transitions at the listener causes a fault and releases its outputs.

The line rate uses 40 clocks per bit at 60 MHz. J has D− high, K has
D+ high. A zero flips J/K and a one keeps the same state. The number of
ones and the line polarity are encoded in the program counter. Each
transition uses STEP and BRANCH. After six ones the required transition
occurs even if the source has no data left. End of packet is two SE0
cells, one driven J and release. See the [USB 2.0 specification](https://www.usb.org/document-library/usb-20-specification),
sections 7.1.8–7.1.10 and chapter 8.

| Chip program | Words | Pins and behavior |
|---|---:|---|
| Serializer | 62 | P0 D+, P1 D−, P2 source input, P3 request output. Checks that the first SYNC bit exists and is zero before driving the pair. |
| Feeder | 12 | P0 stream output to serializer P2, P1 request input from serializer P3. Each TX byte supplies four bits of the packet. The feeder can run on a separate clock. |
| Receiver | 58 | P0 D+, P1 D−, P2 decoded data, P3 valid. A 40-clock cell with P3 high carries one raw bit. A driven cell with P3 low is a stuff interval. |
| Optional fixed device | 59 | Runs the original address 112 endpoint 4 IN-to-NAK program on P0/P1. This independently recognizes two requests and rejects two others in each test run. |

The receiver locks to the first K and samples the two rails on adjacent
clocks near each cell center. It releases its output pair after detecting
SE0 and verifies the remaining SE0 and J cells. In the shared-clock RTL
test its stream starts 24 clocks after the serializer starts SYNC.
Consumers need that cadence and the packet boundary. The valid signal can
stay high across successive cells. This example does not recover a clock
from arbitrary drifting sources.

## Try it

Use Node 22 and Icarus Verilog with VVP. The formal check uses Yosys.
Run these commands at the repository root.

```sh
node protocols/usb/live
node protocols/usb/live/test.js
node protocols/usb/live/test.js --all-rtl
node protocols/usb/live/prove.js
```

The [generator](index.js) emits assembly, listings, hex, binaries and
three sample TX row files in `out/usb-live`. The [regression](test.js)
also saves input rows and measured waveforms in its `source-*`
directories. Each line of `wire.txt` gives one measured symbol per cell.
S and D denote serializer and fixed device. R denotes receiver slots,
where 2 represents zero, 3 represents one and 0 represents a stuff gap.

Generate new TX rows without changing the images.

```js
const {token,data} = require('./protocols/usb');
const {rows} = require('./protocols/usb/live');
const request = rows(token(112,4));
const response = rows(data([0xff,0x00,0x7e,0xf8]));
```

1. Load each program once through the [public loader](../../../rtl/README.md).
   The test uses one unpaired lane in each wrapper. The USB pair idles at J.
   The stream and request inputs default low. Connect the request and stream
   outputs back to their own pad inputs too. Their branch instructions read
   the driven levels.
2. Send the feeder CLEAR with B0 to begin or refill its TX burst. PUSH
   each byte returned by `rows`, including the zero sentinel. This uses
   9 rows for an IN token and 25 for DATA0 with an eight-byte payload.
3. Arm the receiver, then RUN the feeder and serializer. No host action is
   needed between the first request and completion. Wait for completion,
   check all statuses, and repeat from step 2 with the next packet.
   The optional fixed device must also be armed before a request.

Each TX row has four pairs in least-significant-bit-first order. The first
bit of each pair is a valid flag and the second is data. The feeder drives
valid in response to request high and data in response to request low.
The serializer samples its synchronized P2 at ticks 18 and 39. During a
sixth one P3 remains low and the source waits. The zero sentinel tells the
serializer to end after the present cell. The feeder bounds request waits
to 512 clocks for a rise and 128 for a fall. Hold both levels long enough
for round-trip pin synchronization and feeder processing.

## Evidence and limits

The cycle model runs 2,338 inputs, including all 2,048 seven-bit
address and four-bit endpoint combinations, every one-byte DATA0 value,
lengths zero through eight, and ACK, NAK and STALL. Some combinations
exercise encodings without corresponding to usable endpoints.
Eighteen inputs require a stuffed bit immediately before EOP. The largest
measured insertion count is twelve.

The default RTL suite runs 346 packets at nominal clocks and 36 each at
two other feeder rates. The extended suite instead runs all 2,338 at
nominal clocks, totaling 2,410 clean transmissions across the three runs.
Only the feeder clock changes. Its simulated periods are 14, 16.666 and
23 ns. Every run loads the wrappers once through their pins, checks
timeout recovery, injects three listener errors and then sends clean data.
The bench checks every cycle for ownership and stability. The independent
JavaScript monitor decodes the emitted wire states, checks the PID and CRC
residue, and compares every receiver slot against the recovered data.
The CRC calculation uses a different polynomial orientation from the source.

[Temporal induction](serializer_formal.sv) compares the serializer to an
independent state machine with arbitrary synchronized input bits for
arbitrarily many cycles. [The proof script](prove.js) preloads the actual
62 words into a local copy of the ASIC core and exposes its elapsed count.
It checks the output values and enables, status, PC and timing through
startup, either polarity, all run lengths, stuffing and termination.
The two feedback branches require P3 to have settled low by tick 39.
Two additional SAT queries produce witnesses for a six-one run and a
completed packet.

[Listener induction](listener_formal.sv) checks the 58-word receiver
against an arbitrary correctly stuffed NRZI stream. A first synchronized
K starts acquisition. The first decoded slot follows 21 clocks later,
or 24 including wrapper input synchronization. Every slot lasts 40 clocks.
The reference chooses each next bit or end independently, forces a zero
after six ones and constrains both rails at the center sample pair.
The valid loopback must be low on tick 37 of a stuff slot. The checker
compares every drive, enable, instruction boundary and status, including
acquisition timeout and release at EOP. Two SAT witnesses reach a stuff
gap and a successful termination. These proofs cover the individual
programmed cores under their input contracts. The loader, malformed
signals, physical timing and connections between cores are separate checks.

CRC5 and CRC16 are **computed by the host**. The streaming receiver
checks line coding and framing but leaves packet content validation to a
consumer. A malformed PID or wrong CRC can pass it. An upstream stall
after packet start can cause early termination or wrong data. The
serializer requires a compliant source and an external timeout if the
stream never ends. The demonstrations exercise digital packets and a
fixed NAK peer. They do not establish USB enumeration, general transaction
handling, electrical compliance, or operation on fabricated silicon.
