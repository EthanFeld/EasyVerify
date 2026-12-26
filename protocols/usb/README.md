# A low-speed USB IN transaction in 64 words

For variable packets, see the [streaming firmware](live). It handles NRZI,
inserts and removes stuff bits at runtime, and leaves CRC to the host.
This page covers the separate fixed host and device transactions.

Two copies of the Tiny Tapeout design exchange packets over P0 (D+) and P1
(D−) in simulation. The host requests one interrupt byte. The device returns
`FF`, which forces bit stuffing on the wire. The host sends ACK only if the
reply matches. A second pair exercises an endpoint with no data ready.

Run from the repository root with Node.js and Icarus Verilog.

```sh
node protocols/usb/test.js
```

| Exchange | Host words before → after | Device words before → after | Measured gaps in bit times |
|---|---:|---:|---:|
| IN address 109, endpoint 1 → DATA0 FF → ACK | 194 → 64 | 154 → 59 | 3.624–4.511 |
| IN address 112, endpoint 4 → NAK | 95 → 45 | 128 → 59 | 3.717–4.394 |

The expanded programs exceed both 64-word stores. EasyVerify packs their
repeated checks and drive intervals and checks the result against the
expanded source. The device uses the same RTL as the other protocols. To
inspect or load the four programs, run
`node protocols/usb/index.js build/usb`. Each stem has assembly, a listing,
hex and a little-endian binary. Load each role on a separate instance with
the [ordinary host interface](../../rtl/README.md), arm the device first,
then start the host within the device's 2,048-clock deadline.

## How the handshake works

[The generator](index.js) computes the expected token CRC5 and data CRC16,
inserts zeroes after six consecutive ones, and encodes NRZI from idle J.
One bit occupies 40 clocks at nominal 60 MHz. STEP drives both lines through
SYNC, packet bits, two single-ended zero cells and one J cell before release.

On receive, WAIT finds the first K. A pair of one-clock WAITs checks both
lines near the middle of each bit on adjacent clocks, including SYNC,
stuffed bits, the CRC and end of packet. A mismatch produces a timeout and
keeps the outputs released. A complete match allows the reply to run. Each
transaction proceeds without host software intervening between packets.

## Evidence and limits

[The bench](tb_usb.v) loads the real wrappers over their pins, using the
[SPI test's endpoint loader](../target/tb_target.v). Host clock half-period
is 8,333 ps. Device half-periods are 8,250, 8,292, 8,333, 8,375 and 8,416 ps.
An [independent decoder](test.js) checks every driven clock, packet lengths,
PID complements, decoded fields, two stuff bits in DATA0 and CRC residues.
It measures gaps from the SE0-to-J edge to the following K, with limits of
2–6.5 response bit times for the device and 2–7.5 for host ACK.

At equal clocks, 408 negative trials change what one receiver sees. In each
pair three trials substitute a valid token for another address, endpoint or
PID. The rest corrupt D+, D− or both for every individual cell of the
request and reply, including the end markers. This gives 243 trials for
DATA0 and 165 for NAK. A bad token suppresses the reply. A bad response
faults the host and suppresses ACK. Each pair then succeeds again without
reloading either image.

The [capacity survey](survey) checks 7,620 candidate images. Across 1,905
address and endpoint combinations, both sides fit in 1,655 cases for NAK
and 110 for DATA0 FF with ACK. These counts measure compilation only.

This is a fixed transaction recognizer. Address 109 was selected because
the stuffed DATA0 exchange fits both stores. Different packets need new
images and might exceed the word limit. CRC arithmetic and stuffing happen
at compile time. The device releases after DATA0 and the external monitor
checks ACK. There is no device-side ACK tracking, retry, enumeration,
general data reception, or clock recovery after the first edge. A device
must be rearmed after each exchange, including unrelated traffic. The
five simulated clock ratios do not establish the full USB jitter budget or
electrical compliance. A real bus needs a suitable physical interface.

References include the [USB 2.0 specification](https://www.usb.org/document-library/usb-20-specification)
§§7.1.8–7.1.11, 7.1.18.1 and chapter 8, and the
[USB-IF CRC examples](https://www.usb.org/sites/default/files/crcdes.pdf),
page 5. The test checks the latter's IN token for address 0x70 and endpoint 4.
