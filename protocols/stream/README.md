# USB from field bits to a CRC verdict

Load an address and endpoint, or up to eight data bytes. Issue RUN. The
sender computes the CRC while emitting the packet. The listener on the
same two digital wires recovers the bits and checks the residue with its
own copy of the CRC firmware. The only connection between the two sides
carrying packet information is D+ and D−. The host selects the format on
each side at launch. It never supplies the CRC, stuffing schedule or
transition times, and never reads back an intermediate value.

**[Save the interactive capture](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/protocols/stream/index.html)**
and open it offline. Try IN 112.4, the damaged packet and the clean retry.
On the second launch the bench inverts one feedback sample for one clock.
The token address and endpoint survive. The transmitted CRC changes from
`0x0E` to `0x11`. The second CRC bank sees a residue of zero in place
of `0x06`, the judge faults, and the independent fixed device stays silent.
On retry the pulse and the NAK both return. Compare IN 113.4. Its CRC
passes even though the device ignores the address.

## Reproduce

Use Node.js 22, Icarus Verilog and vvp in the repository root. The
translation check also needs Yosys and Z3.

```sh
node protocols/stream/test.js
node protocols/stream/oracle-test.js
node protocols/stream/slice-test.js
node protocols/stream/frame-test.js
node protocols/stream/receive-proof.js --full
node protocols/stream/test.js --all-rtl --prove --damage
node protocols/stream/viewer-test.js
```

Each RTL run prints a new folder under `out/stream`. Run
`node protocols/stream/viewer.js --check RUN_FOLDER` with that path to
check the standalone page against **both** public-pin logs. Omit
`--check` to rebuild the page. The short and full suites select the same
37 examples for the viewer. `node protocols/stream` generates just the
programs. The [CI job](../../.github/workflows/verification.yaml)
publishes the binaries and captured traffic.

| Experiment | What it checks |
| --- | --- |
| [Connected link](tb_stream.sv) | Public loaders, two startup timeouts, pad enables, stable 40-clock symbols, listener alignment, requests, CRC commands, verdict pulse, peer reply and release. 36 valid launches and one damaged launch in the short run. |
| `--all-rtl` | 2,048 IN encodings, all 256 one-byte values, empty DATA0 and three patterns per length from two through eight. Including the fault and retry gives 2,328 launches. |
| [Damage replay](tb_receive.sv) with `--damage` | Change one bit at a time in the field or CRC of IN 63.10 and nine DATA0 specimens, empty through eight FF bytes. Preserve legal stuffing and NRZI. Check all 448 rejections and ten clean retries without reloading. |
| `--prove` | Translation and public-loader checks for the 13 streaming program files, including separate slice positions with identical code. The optional fixed peer is a separate fixture. |

`vectors.txt` contains the TX rows. `wire.txt` contains the driven cells
(1 = K, 2 = J, 0 = SE0), listener slots (2 or 3 for a valid bit, 0 for
stuff), optional peer reply and TX pulse lengths. `receive-wire.txt`
contains the observed accept count, RX pulse lengths and sampled Q0 bits.
`report.json` binds the requested fields to both traces. `receive.txt`
and `damage-wire.txt` belong to the separate corruption replay. The
[oracle](oracle.js) checks the line code, framing and requested fields
and uses MSB-first polynomial long division. Its residues `0x0C` and
`0x800D` have the opposite bit order from the reflected registers.

## What fits on each chip

Every role runs on the unchanged [EasyVerify wrapper](../../src/tt_um_easyverify.v).
No CRC gates or new instructions are added. A program counter represents
up to three remainder bits. The top three bits of the two reflected
polynomials, `0x14` and `0xA001`, have the same taps. This lets both
widths use the same 63-word top program. Each role uses one lane.

| Role | Words | Public connections |
| --- | ---: | --- |
| [Framer](frame.ev) | 62 | P0 valid/data with readback, P1 request, P2 Q0, P3 TX command |
| [Serializer](../usb/live) | 62 | P0 D+, P1 D−, P2 valid/data, P3 request with readback |
| [CRC5 bank](slices.js), low to high | 26, 63 | Two chips store 2 + 3 bits |
| [CRC16 bank](slices.js), low to high | 26, 50, 50, 50, 50, 63 | Six chips store 1 + 3 + 3 + 3 + 3 + 3 bits |
| [Listener](../usb/live) | 58 | P0 D+, P1 D−, P2 decoded data, P3 valid with readback |
| [Receive controller](receive.js) | 23 | P0 decoded data, P1 valid, P2 RX Q0, P3 RX command with readback |
| [Residue judge](receive.js) | 38 | P0 mode readback then accept pulse, P1 valid, P2 RX Q0, P3 RX command |
| Optional [fixed peer](../usb) | 59 | P0 D+, P1 D−, recognizes the specific IN 112.4 exchange |

Each slice drives its lowest bit on P0, reads the next higher slice on P1
(zero at the top), receives its bank's command on P2 and has P3 tied low.
The TX and RX sides have separate banks. On **each** side only the selected
bank may drive Q0. Sending uses 4 chips for IN or 8 for DATA0. Checking
uses 5 or 9 respectively. The simulated fixture instantiates 22 wrappers
to keep both formats loaded and include the fixed peer. The smaller
[paired version](../autonomous) trades the continuous stream and length
for operation on a single chip.

## The handoff, clock by clock

1. [Pack](index.js) eight header rows, one row per group of up to three
   protected bits, then one constant trailer selector. That is 13 TX bytes
   for IN or 9–31 for DATA0. There is no length-specific CRC table.
   Launch the all-ones banks, listener roles, framer and serializer.
2. The serializer requests one raw bit every 40 clocks. After six
   consecutive ones it inserts its own transition, extending the request
   gap to 80 clocks. No request means no shift, even on a final stuff bit.
   The first 16 bits carry SYNC and PID and bypass the CRC.
3. For each field bit the framer reads data and Q0 and encodes their XOR
   as a pulse. A high time of 5 or 6 clocks means zero, 15 means one.
   From the synchronized rising edge each slice samples feedback where
   needed at +12, tests for STOP where needed at +23 and takes carry at
   +24. A changed Q appears at +24 through +26. The slices rearm in time
   for the next command.
4. The trailer sends inverted Q0 while shifting with zero feedback.
   After 5 or 16 shifts the framer drops valid and sends a 28-clock STOP.
   The serializer finishes with two SE0 cells and J.
5. The listener supplies a bit and valid every 40 clocks. The receive
   controller skips 16 header cells, folds the field **and** received
   CRC, skips isolated stuff gaps and recognizes two empty slots as end.
   It clocks out 16 bits regardless of format. The judge compares the
   first 5 or 16 with `0x06` or `0xB001`. A match drives a 32-clock
   pulse after the packet. The first mismatch faults the judge and the
   remaining roles still finish and release their pins.

## What the checks establish

The [packed slice checker](slice-test.js) derives transitions from the
actual instructions and compares all 131,136 state/input pairs with an
independent polynomial step. The two all-ones registers stay equal on
equal field bits. From **every** possible common state the sender drains
to zero and the receiver reaches its required residue. For each possible
distance from a flipped bit to the end, the checker verifies a nonzero
state difference over all states and both next bits. This covers arbitrary
protected bit patterns through 80 bits under the shared bit-stream
contract.

The [framer check](frame-test.js) explores 20 descriptors and 768 local
request transitions with both Q0 levels and 40/80-clock gaps. The
[receive check](receive-proof.js) tests the slot boundaries and all
65,568 possible residues. The [codec checks](../usb/live/prove.js) cover
the serializer and listener separately. The component checks assume
their documented pin timing. The integrated RTL evidence is a finite
campaign, with exhaustive IN and one-byte DATA0 coverage in the full run.

This is a synchronous digital experiment at a nominal 60 MHz and 40 clocks
per low-speed cell. It assumes known packet type, valid SYNC/PID slots
and a common clock. Both receive programs must be waiting when the first
valid slot arrives, within their 2,048-clock startup windows. The judge
checks the CRC alone. Require a clean listener status as well as the
CRC pulse, since a malformed end may still leave the right residue.
Length, PID, framing
and intended content are checked separately by the bench and oracle.
The verdict arrives too late to generate an immediate USB handshake.
The fixed peer recognizes a particular request independently. There is no
claim of electrical compliance, clock drift tolerance, a general USB
endpoint or physical timing closure for the inter-chip wiring.
