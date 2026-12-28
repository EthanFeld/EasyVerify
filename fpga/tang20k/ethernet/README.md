# 10BASE-T digital loopback on Tang Nano 20K

The [bench](bench.sv) sends a new three-frame sequence for every UART request. Two [EasyVerify wrappers](../../../protocols/ethernet/ev_eth_link.sv) run separate transmit and receive programs loaded through their public pins. A register returns the encoded Manchester pair to the receiver. No Ethernet signals leave the FPGA. This synchronous loopback exercises the digital link, including clock recovery. Independent oscillator drift, an analog interface, cabling and switch interoperability require separate testing.

| Frame | Input to MAC | Expected result |
|---|---|---|
| First | 15 to 46 bytes, selected by the challenge | Deliver a 60-byte body, including zero padding |
| Damaged | 64 bytes | Reject with reason 6 and deliver zero bytes |
| Recovery | 1,514 bytes | Deliver the full body, including 1,500 payload bytes |

The source address and payload depend on the request. For the damaged frame, the injector reverses polarity for both halves of the first FCS bit. This preserves Manchester timing. The checker verifies that six clocks were inverted and waits for the bad-FCS result before sending the recovery frame.

The checker validates every delivered octet, packet boundaries and lengths. It accepts one byte every nine clocks to exercise the receive FIFO under backpressure. A separate CRC-32 accumulator processes only delivered bytes, covering both accepted bodies in order. The host regenerates those bytes independently and checks the result with Node's zlib.

## Reproduce

Run from the repository root with Node.js 22 and Icarus Verilog on PATH.

```sh
node fpga/tang20k/ethernet/sim.js
```

The simulation runs the board top with a 60 MHz clock in place of the physical PLL. It tests the silent power-on challenge 00 and sends challenges 29 and FF over the UART pins. It compares every transmit clock, error-injection window and delivered byte with the software model. It also decodes and checks the two UART responses.

To simulate and route the image, use PowerShell with Gowin Education 1.9.11.03. Set `GOWIN_HOME` to the directory containing `IDE` if installed elsewhere.

```powershell
./fpga/tang20k/ethernet/build.ps1 -Tag myrun
```

Use a fresh tag. The build assembles both programs, emits `eth_rom.vh` and copies the board constraints, PLL and RTL into `out/tang-ethernet/myrun/`. The build checks the device, clock target and setup and hold violations. The output image is `impl/pnr/ethernet.fs`. Neither command programs a board.

The `eth1` build for GW2AR-LV18QN88C8/I7 revision C used 1,519 of 20,736 logic units, 820 registers and 4 of 46 BSRAM blocks. Gowin reported 80.120 MHz for the 60 MHz clock domain, with zero setup and hold endpoint violations. This is a timing estimate. The tool warned that the 27 MHz PLL reference uses generic routing (PR1014). All user logic runs from the PLL output.

## Read a board running this image

Allow at least 20 ms for startup. A silent run with challenge 00 exercises the LEDs. Active-low LED indices 0 through 5 indicate first frame passed, damaged frame rejected, recovery passed, wrappers ready, overall success and failure. On success, LEDs 0 through 4 light.

Use the debugger UART at **115200 baud, 8N1, no flow control**. Send one arbitrary binary byte and read the complete 16-byte reply before issuing another challenge. Requests during a run or reply are ignored. Multi-byte integers use little-endian order.

| Byte offset | Meaning |
|---|---|
| 0–2 | ASCII `EVE` |
| 3 | Echoed challenge |
| 4 | Status, expected `9f` |
| 5 | Middle frame rejection reason, expected 6 |
| 6–7 | First delivered length, expected 60 |
| 8–9 | Recovery length, expected 1,514 |
| 10–13 | CRC-32 of the two delivered bodies, including padding |
| 14 | Inverted clocks, expected 6 |
| 15 | XOR of bytes 0 through 14 |

Status bits from 0 to 7 indicate wrappers ready, link activity, first success, expected rejection, recovery success, wrapper fault, checker failure and idle. The checker also reports failure on timeout.

Use [capture.html](capture.html) for a ping and all 256 challenge values, then check the saved JSON with [audit.js](audit.js). The following single-response example comes from simulation.

```sh
node fpga/tang20k/ethernet/check.js 29 455645299f063c00ea05d4db8a7206c4
node fpga/tang20k/ethernet/audit.js path/to/capture.json
```
