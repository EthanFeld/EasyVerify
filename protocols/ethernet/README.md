# Dynamic 10BASE-T at the digital interface

Two ordinary EasyVerify programs send and recover Manchester-coded Ethernet frames. A frame can contain a different destination, source, type and payload on every transfer. Both programs stay resident. A maximum-size packet takes **12,208 bit cells** including preamble and FCS. The transmitter uses 18 instructions and the receiver uses 28.

The most demanding [simulation](results.json) used a peer with a 1% longer bit period and up to 2 ns of edge jitter. Over one maximum-size frame the recovered midpoints accumulated **733 clocks of drift** relative to a fixed six-clock sampler. All 1,514 bytes, including the 1,500-byte payload, matched. The opposite timing excursion accumulated −732 clocks on the 1,499-byte payload.

## Where the work runs

| Component | Responsibility |
|---|---|
| [TX program](program.js) on one unchanged chip | Converts each raw bit into two timed levels, emits the end pulse and returns to idle |
| [RX program](program.js) on a second chip | Finds carrier, searches for each mid-bit transition, recenters and emits one bit and strobe per cell |
| [Streaming MAC](ev_eth_mac.sv) in companion logic | Delimiter, padding, length, bit order, CRC-32 generation and checking, error handling and interpacket gap |
| [Link and buffer](ev_eth_link.sv) in companion logic | Boot over public pins, idle pulses, line checks, two receive slots and client backpressure |
| External analog front end | Would have to translate the three digital states into electrical signals and provide qualified receive levels |

The two chips are separate instances of [the tapeout wrapper](../../src/tt_um_easyverify.v). Each program uses all four pins in single-engine mode. The ASIC sources and memory limits are unchanged. The companion RTL and packet RAM are outside the ASIC area figures. This experiment is separate from the original [256-bit challenge](../../challenge).

This is a **fixed, full-duplex digital link** for untagged frames. It does not implement a copper transceiver, pulse shaping, isolation, receiver squelch, auto-negotiation, auto-polarity, half-duplex collision handling or an address filter. Interoperability with a switch and electrical conformance remain untested. The [Tang Nano experiment](../../fpga/tang20k/ethernet) loops the digital pair inside the FPGA.

## Run your own packet

Use Node.js 22 and Icarus Verilog with `vvp` on PATH. Run from the repository root.

```sh
node protocols/ethernet/frames.js ff:ff:ff:ff:ff:ff 02:00:00:00:00:01 88b5 12345678
node protocols/ethernet/test.js --loopback out/ethernet/custom/frame-0.body.bin
```

The second command boots both chips over their pin interfaces, streams the input, checks each transmitted clock against the [reference](frames.md), then reads the accepted bytes with backpressure. Open `loopback/received.pcap` under the printed run directory. It contains bytes actually delivered by the simulated receiver with synthetic timestamps. Supply one to ten body files, 14 to 1,514 bytes each, beginning with the destination address and excluding preamble, FCS and gap.

## Use the RTL

Run `node protocols/ethernet/program.js` to generate `out/ethernet/eth_rom.vh` and the listings, binary and hex images. Include that directory in the search path. Compile `src/ev_core.v`, `src/tt_um_easyverify.v`, `protocols/ethernet/ev_eth_mac.sv` and `protocols/ethernet/ev_eth_link.sv` with SystemVerilog enabled. Instantiate `ev_eth_link` and supply a continuous 60 MHz clock.

1. Hold `rst_n` low through a clock edge. Release it and wait for `ready`. Two concurrent loaders use CLEAR, byte PUSH and RUN, waiting for both edges of the host echo. A loader failure or unexpected halt raises `fault` and requires reset.
2. Supply a byte when `tx_valid && tx_ready`, with `tx_last` on the last byte. The first transfer starts the preamble. Have the next byte available 432 clocks later and subsequent bytes every 48 clocks. Hold each until accepted. A missed deadline, short header or excessive length signals `tx_error` and poisons the FCS. Finish the interrupted input through `tx_last` so the MAC can resynchronize.
3. Both `tx_pair` and `rx_pair` use 01 for positive, 10 for negative, 00 for quiet and 11 for invalid. Supply coherent digital states. The synchronizers do not repair skew between analog comparators. External runt pulses, metastability and setup/hold behavior are outside the model.
4. Each good packet produces one `rx_good` event. Read the oldest committed packet on `rx_valid && rx_ready`. Its `rx_first`, `rx_last` and `rx_length` accompany the data, including padding and excluding the FCS. If both slots are occupied at the first provisional byte, the entire incoming packet is discarded. An `rx_bad` event carries a [reason code](mac.md). A client never sees the rejected packet's speculative bytes.

The transmitter reserves 96 bit times from the last FCS bit to the next preamble. Its final continuous positive level lasts 15 clocks including any final positive half-cell. Every 960,000 idle clocks it sends a six-clock normal link pulse. A frame offered during the pulse waits through a 96-clock guard. The receiver distinguishes isolated positive pulses of 4–8 clocks, requires the final positive run of a frame to last 12–20 clocks and checks interior runs of 2–7 clocks. After carrier drops it requires 12 further quiet clocks to rearm. The advisory `link_up` signal follows three spaced pulses or a valid packet and times out after 6,000,000 clocks of inactivity. It does not gate traffic. This simple monitor is specific to the bench.

## How the program recovers time

P0 is the positive sign and P1 indicates activity on the receiving chip. No clock from the sender enters the chip. The program samples the first half one clock after acquisition. On detecting a midpoint at sample `m`, the next STEP drives P2 with the decoded bit and P3 high for one clock. At `m+4` the receiver checks the following first half. At `m+5`, `m+6` and `m+7` it looks for the opposite level. The first match becomes the new origin. Missing all three parks the receiver until quiet. The line monitor checks for illegal runs, unexpected transitions after parking and malformed ends.

[Temporal induction](formal) proves one correct recovered strobe per bit for an arbitrary continuous Manchester stream with sampled halves of 2–4 clocks and adjacent midpoints 5–7 clocks apart. The transmitter and receiver controller checks also cover arbitrary pin inputs. A separate MAC proof checks the CRC update and serial FCS residue for aligned, faithfully transferred bits. The loader, analog front end and complete frame-buffer system are outside these proofs.

## Reproduce the evidence

```sh
node protocols/ethernet/test-frames.js
node protocols/ethernet/mac-test.js
node protocols/ethernet/test.js --check
node protocols/ethernet/formal/prove.js
node protocols/ethernet/formal/crc.js
node protocols/ethernet/area.js
```

The first command uses Node alone. The next two use Icarus. The final three use Yosys, with Gowin family mapping required for the [area estimate](area.md).

| Check | Result |
|---|---|
| Software reference | All 1,501 payload sizes compared with zlib. The strict packet decoder rejected 12,784 individual bit flips across two sizes. |
| MAC-only RTL | 22 TX cases and 68 RX cases, including every FCS bit, underruns, reset and recovery |
| Two-wrapper loopback | Eight packets delivered, each active TX clock checked and 576 clocks minimum gap |
| Simultaneous TX with independent RX | Eight outgoing packets, nine received intact, twelve deliberate rejections across all seven codes |
| Clock recovery | Independent RX accepted frames contained 1,183 five-clock intervals, 27,748 six-clock intervals and 1,169 seven-clock intervals |

The [integration test](test.js) changes line levels at independently scheduled picosecond times. The simulated receiver clock period rounds to 16,666 ps. Stress offsets are relative to six such clocks. Pulse and loss timers are shortened to 1,024 and 6,400 clocks, respectively. Negative cases include a full queue, bad delimiter, data or FCS damage, runt, oversize, non-octet data, missing transitions, invalid levels, truncation and short or overlong end signalling. A final good packet checks recovery. Every run writes `summary.json`, TX edges, RX verdicts and PCAP files in its own output directory.

Timing references include [Intel's Ethernet MAC guide, §4.1.4](https://cdrdv2-public.intel.com/705253/ug_ethernet-19-2-0-683402-705253.pdf#page=38) for interpacket spacing and the [Tektronix physical layer test guide](https://download.tek.com/document/55W_26293_0_0.pdf#page=8) for link pulses. The numerical acceptance windows above describe this implementation.
