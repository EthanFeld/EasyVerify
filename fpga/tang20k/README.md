# EasyVerify on a Tang Nano 20K

The [four-sender experiment](grant) uses ten instances at 27 MHz. A
single grant sample gave the wrong answer on 64 of 256 physical
requests. The three-sample transmitters delivered every expected frame.

The [second board experiment](cluster) uses programmable UART firmware
on physical pins and 14 cooperating instances on a 27 MHz clock. The
measurements below refer to the original 60 MHz internal USB test.

**All 32 hardware samples matched simulation.** On 26 December 2026, two
copies of the [tapeout RTL](../../src) ran a fixed low-speed USB exchange
on a single FPGA. The host requested one byte from address 109, endpoint 1.
The device returned DATA0 FF. With a clean reply the host sent an ACK.
Corrupting one symbol at either receiver changed which peer spoke next.

| Case | Host drive | Device drive | Interval | Injected | What changed |
|---|---:|---:|---:|---:|---|
| Clean | 2,160 | 1,800 | 4,225 | 0 | Request, response and ACK |
| Damaged request | 1,400 | 0 | 3,466 | 40 | Device stayed silent and host timed out |
| Damaged response | 1,400 | 1,800 | 3,342 | 40 | Host withheld the 760-clock ACK |

All durations are in 60 MHz clocks. Interval counts clocks between successive
CHECK strobes, including control overhead. The [sequencer](../probe.v)
verifies both status bytes, bus ownership and drive durations, and halts on
failure. The [monitor](monitor.v) counts CHECK events and records the latest
measurements for each case. The fixed cases repeat autonomously. Serial
requests read the monitor without starting a transaction.

## What the capture shows

After a separate ping, 32 consecutive responses contained 96 case snapshots.
The counter advanced from **1,051,820 to 1,113,936** between samples 1 and 32.
That is 62,116 additional checks across the same three cases. No retries,
reconnects or failed packets were recorded. The browser took 3.821 seconds
including polling gaps. The median serial round trip was 15.95 ms.

The USB signals stayed inside one FPGA on a shared clock. The board's USB
debugger carried the serial readout. External USB electrical behavior,
enumeration, arbitrary packets and fabricated ASIC operation remain untested.
The [separate USB tests](../../protocols/usb) decode the digital waveforms.

## Check the evidence without a board

Run from the repository root with Node.js 22. The first command checks the
[raw download](EV20-20261226161823695.json) against the digest in
[run.json](run.json), then decodes the bytes independently of the browser.
The second also requires Icarus Verilog and VVP. It regenerates the loader's
494 commands and simulates both the sequencer and serial packets using a
behavioral PLL. A second Gowin build reproduced the binary byte for byte.
Only the creation time comment differed in the text bitstream.

```sh
node fpga/tang20k/check.js
node fpga/tang20k/sim.js --reference
```

The source revision in the run record identifies the two cores and the
sequencer. The reference check also verifies the hashes of the board files
and regenerated loader. The [original capture page](archive/capture.html)
checked a range for each interval. The offline replay and current live page
require the exact counts above. Use the current page for new measurements.

Each 32-byte reply carries the ASCII header EV20, echoed request byte,
status 0xAF on success, a 32-bit counter, three seven-byte records and
an XOR checksum. Each record stores three 16-bit counts in table order
followed by an eight-bit injection count. Integers are little-endian.
The build identity comes from the archived inputs and programmer observation.
Only the four-byte protocol header travels over UART as an identifier.

## Repeat the physical run

The measured build used Gowin V1.9.11.03 Education and GW2AR-LV18QN88C8/I7
revision C. Set GOWIN_HOME if installed elsewhere. From Windows PowerShell
run the following with a fresh tag. The command simulates and builds only.

```powershell
.\fpga\tang20k\build.ps1 -Tag uart1
```

1. Check the device, [pin assignments](board.cst) and timing report. The
   27 MHz clock enters on pin 4. UART RX and TX use pins 70 and 69.
2. Scan the board in Gowin Programmer. Select GW2AR-18C and **SRAM Program**
   with `out/tang20k/uart1/impl/pnr/easyverify.fs`. This load lasts until
   power loss or reconfiguration. The measured run used USB Debugger A,
   channel 0 at 2.5 MHz. The programmer reported Finished in 7.52 seconds,
   user code 0x0000433C and status 0x00006020. The GUI supplied no exit code.
3. Open [capture.html](capture.html) locally in Chrome. Select **Connect**
   and choose the board's UART interface B at 115200 8N1. It was COM6 on
   the test PC. After the ping passes, select **Run 32**, **Save JSON**
   and **Disconnect**. Start a fresh page for each independent run.
4. Run `node fpga/tang20k/check.js path/to/capture.json` on the saved file.
   This expects one uninterrupted session. Keep partial downloads for diagnosis.

The measured image used 1,980 of 20,736 logic units, 994 registers and five
BSRAM blocks. Gowin estimated 83.245 MHz maximum with +4.654 ns setup and
+0.229 ns hold slack at the 60 MHz target. Warning PR1014 flagged generic
routing into the PLL for the 27 MHz input. The run establishes functional
behavior on this board at the target clock only.
