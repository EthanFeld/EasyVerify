# USB CRC generation and checking in two EasyVerify lanes

For automatic transfer into the serializer and a separate on-wire CRC
checker, see the [distributed streaming implementation](../stream).
It supports eight DATA0 bytes by using more copies of the same chip.

One unchanged chip computes USB token CRC5 and short DATA CRC16 values in
firmware. It can also compare received CRC bits and report which ones differ.
The same 49-word image in lane A and 9-word image in lane B handle every
supported packet. After RUN the host leaves both lanes alone until DONE.

For example, change IN address 112 to 113 while retaining endpoint 4.
Only the data rows change. Lane B sends exactly the same coefficients and
timing. Lane A reads the changing bits, takes different branches and writes
the five new CRC bits to its RX rows.

## Reproduce

From the repository root, use Node.js 22 and Icarus Verilog with vvp.
The translation check also requires Yosys and Z3.

```sh
node protocols/autonomous
node protocols/autonomous/prove.js
node protocols/autonomous/test.js
node protocols/autonomous/test.js --all-rtl --prove
```

The first command writes assembly, binaries, listings and all ten fixed
profiles to `out/autonomous`. Each test run prints a fresh directory
containing the exact firmware, interleaved TX bytes in `rows.txt`, measured
RX bits in `rx.txt` and the USB pin capture in `wire.txt`.

The [public-pin bench](tb_crc.sv) loads both images once. It checks the
pad values, enables and retirement time on every execution clock. It
holds the coefficient wire low, then high, and requires both runs to
fault A without committing a partial row. B finishes independently. The
next launch uses the same two images.

The [regression](test.js) covers 20 clean generations and one deliberately
changed coefficient. In checking mode, it supplies five valid packets and
all 128 individual one-bit corruptions of their protected fields and CRCs.
`--all-rtl` adds every one of the 2,048 address/endpoint encodings and
all 256 one-byte DATA values to the generation tests. A separate normal
polynomial divider checks each codeword against the USB residue.

The [wire test](wire.js) copies the measured CRCs from the first 21
generations into the [live USB codec](../usb/live). Its three wrappers
feed, serialize and receive the stream. An independent monitor checks
NRZI, stuffing, end of packet, decoded content and CRC residue. A fourth
wrapper running the existing fixed IN 112.4 peer must issue a NAK, stay
silent when one CRC bit is wrong, then issue a NAK again. The codec can
decode a signal perfectly even when its CRC is wrong.

For an existing structural netlist run
`node protocols/autonomous/test.js --routed NETLIST LIBS`, where LIBS is
the corresponding IHP `libs.ref` directory. This runs the paired bench
with a smaller set of ten one-bit corruptions. Each nonempty field has a
fault in the first data bit and another in the first CRC bit. The empty
DATA packet instead flips the first and last CRC bits in separate runs.
The routed test skips the codec replay.
The caller must check the layout and PDK provenance.

## How the chip does the arithmetic

A CRC of fixed length is an affine map on bits. Each output is the
parity of a fixed subset of the input and, sometimes, a constant one.
[The profile compiler](index.js) starts with formal variables in a
reflected polynomial shift register. It derives the masks from the
polynomial, field length, initial ones and final complement before
seeing any packet values. The token field is the seven address bits
followed by four endpoint bits. DATA uses only the payload. Both use
least significant bit first within each field or byte.

1. Connect P2 to P1 and read driven P0 back at its own pad. Give P0 a
   low idle level during launch. Only P0 and P2 drive. P3 is unused.
2. [Load A, then B](../../rtl/README.md) using CLEAR 0 and CLEAR A5.
   Select the appropriate length profile and send CLEAR B0.
3. PUSH the interleaved A and B bytes from `rows`. A receives the same
   seven-bit chunks of the raw field for each output bit, with a constant
   one appended and zeros for padding. For comparison, append the
   corresponding received bit too. B receives the fixed masks. There
   is no host XOR of packet data.
4. RUN once. A rotates its data onto P0. B presents mask bits on P2.
   The control flow in A switches between even and odd only when both
   inputs are high. B marks the seventh term and supplies a check pulse
   between terms. The high bit of each B byte clears the carry on the
   final row of each output group.
5. Every row records parity in RX A. The latched P0 level carries
   unfinished parity through the chained HALT. After DONE check both
   counts and the fault flag. Read the last A slot in each group.
   The result is the CRC in wire order, or in comparison mode a mismatch
   vector where all zeros mean success.

```js
const {profile,rows,read} = require('./protocols/autonomous');
const bits = (x,n) => Array.from({length:n},(_,i)=>(x>>i)&1);
const field = bits(112,7).concat(bits(4,4));
const plan = profile(5,11);
const pushBytes = rows(plan,field);
// After receiving all RX A slots in order, extract read(plan,rxA).
// For comparison, stage rows(profile(5,11,true),field,receivedBits).
```

## Cost and limits

Each row takes 108 clocks, including HALT. Each term gets 14 clocks.
The initial branch reads the incoming carry. The seventh dispatch at
clock 91 selects a tail that samples parity at clock 98, drives the
next carry at clock 103 and retires at clock 107. Data and mask
values never change the total. At 60 MHz this gives the following
execution times, excluding loader transfers and readback.

| Protected field | Paired rows | Execution clocks | Time |
|---|---:|---:|---:|
| 11-bit IN | 10 | 1,080 | 18 µs |
| DATA, zero bytes | 16 | 1,728 | 28.8 µs |
| DATA, one byte | 32 | 3,456 | 57.6 µs |
| DATA, two bytes | 48 | 5,184 | 86.4 µs |
| DATA, three bytes | 64 | 6,912 | 115.2 µs |

The repeated input copies trade storage and host transfers for small
firmware. The 64-row store limits DATA to three bytes per run. This is
a precomputation or post-reception pass. The host still moves bits
between the CRC wrapper and the separate USB codec and adds the PID.
This experiment makes no USB turnaround, enumeration, electrical
compliance or single-chip end-to-end claim.

## Why the result generalizes

[The row check](prove.js) exhausts both incoming carries and all 256 × 256
TX pairs in the packed instruction interpreter. It checks a common
feedback delay of two, three and four clocks, for 393,216 executions.
The input at each feedback tick comes from the delayed expected drive,
and the checker requires that same drive at every preceding tick. A
chained launch preserves the previous P0 latch at tick zero. The first
STEP replaces it at tick one. The public wrapper test separately checks
that chaining and the actual synchronizers.

The second check propagates formal bitsets through a normal-order
polynomial divider. For each generation map every input-dependent term
must cancel, leaving the constant residue 0x0c or 0x800d. For comparison,
each returned bit must equal the generated expression XOR the
corresponding received bit. This covers all field values at the stated
lengths under the row packing convention.

`--prove` checks both emitted images over 78 translation intervals with
[the independent reader and solver](../../formal/translation). Its
single-lane loader check is separate from the paired RTL simulation.
These obligations assume correct row packing and a stable digital
feedback link. They do not prove the host software or analog timing.
