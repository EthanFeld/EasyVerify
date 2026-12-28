# Ethernet reference frames

Run these commands from the repository root with Node.js 22 or later. They only write local files and never transmit packets.

```sh
node protocols/ethernet/test-frames.js
node protocols/ethernet/frames.js
node protocols/ethernet/frames.js ff:ff:ff:ff:ff:ff 02:00:00:00:00:01 88b5 010203
```

The second command exports eight vectors to `out/ethernet/reference/`. The last exports one frame to `out/ethernet/custom/`. Pass destination MAC, source MAC, four hexadecimal EtherType digits and an optional hex payload of up to 1,500 bytes. Omit the payload for a header-only input.

- `frame-N.body.bin` is the exact input to the MAC, starting with the destination address.
- `frame-N.wire.bin` includes seven 55 octets, the D5 start delimiter, the body, any required zero padding and the four FCS octets. It contains no idle time or end signalling.
- `frames.pcap` contains the padded bodies that pass the reference decoder. Open it in Wireshark to inspect the addresses, EtherType and payload. Timestamps are synthetic. These files contain generated test data.

## Deterministic inputs

The FCS column lists bytes in transmission order. The first request asks for the hardware address of 192.0.2.2 on behalf of 192.0.2.1.

| Index | Payload | Body bytes | Pad bytes | Wire bytes | FCS bytes |
|---:|---|---:|---:|---:|---|
| 0 | ARP request | 42 | 18 | 72 | `51 a7 8d 1c` |
| 1 | Empty | 14 | 46 | 72 | `6b 90 0a 59` |
| 2 | All 00 | 59 | 1 | 72 | `01 7d 7e 8d` |
| 3 | All FF | 60 | 0 | 72 | `1c 88 c6 07` |
| 4 | Repeated 55 | 61 | 0 | 73 | `cd dd 4e 40` |
| 5 | Every octet from 00 through FF | 270 | 0 | 282 | `8c ca e3 5d` |
| 6 | Seeded 1,499 bytes | 1,513 | 0 | 1,525 | `4a 04 fc 58` |
| 7 | Seeded 1,500 bytes | 1,514 | 0 | 1,526 | `43 72 17 76` |

## Use as a software oracle

```js
const eth = require('./protocols/ethernet/frames');
const input = eth.body({
  dst: 'ff:ff:ff:ff:ff:ff', src: '02:00:00:00:00:01',
  type: 0x88b5, payload: Buffer.from([1, 2, 3])
});
const wire = eth.encode(input);
const halfCells = eth.symbols(wire);
const received = eth.decode(eth.unsymbols(halfCells));
const pcapBytes = eth.pcap([received]);
```

- `body` constructs an Ethernet II body with the type in network byte order. `corpus()` returns fresh unpadded inputs. `encode` also accepts opaque bodies of 14 through 1,514 bytes, leaving the length/type field unchanged.
- `crc32` returns an unsigned [CRC-32/ISO-HDLC](https://reveng.sourceforge.io/crc-catalogue/17plus.htm#crc.cat.crc-32-iso-hdlc) value. `encode` covers the destination address through the final payload or pad byte and appends it little-endian. `decode` rejects invalid wire lengths, preambles, delimiters and FCS values. The returned body retains padding because an EtherType alone cannot identify its length.
- `symbols` sends each octet least-significant bit first. A one gives negative then positive levels (`2,1`). A zero gives positive then negative (`1,2`). Each half-cell occupies three 60 MHz clocks. `unsymbols` expects aligned half-cells and rejects idle (`0`), missing transitions and partial octets. Clock recovery, end signalling and idle handling belong to the receiver.
- `pcap(bodies)` preserves each input exactly. Supply accepted frame bodies without preamble, delimiter or FCS. It uses [classic pcap](https://www.ietf.org/archive/id/draft-ietf-opsawg-pcap-06.html) with Ethernet link type 1. Frame starts are spaced by wire time at 10 Mb/s plus 96 bit times, rounded up to microseconds.

The reference decoder checks the complete generated preamble. The RTL receiver can acquire the line partway through the preamble and searches for four 55 octets followed by D5. A mutation early in the preamble may therefore fail the reference check while still permitting hardware reception.

The reference regression checks every supported payload length against Node's independent zlib CRC, inverts every individual bit of one minimum and one maximum wire packet, exercises malformed Manchester inputs and parses all PCAP records across a timestamp rollover.
