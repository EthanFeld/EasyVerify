# One launch, two independent streams

Send **16 individually programmable RGBW pixels** to an LED strip while
exchanging **64 bytes in each direction** over a 1 Mbaud UART. The two
engines share a start edge. The LED waveform then follows its own schedule
while an external peer sets the pace of the serial exchanges. The host
does no work between launch and completion.

| Lane | Firmware | Physical pins | Input per row |
|---|---|---|---|
| A | [RGBW](rgbw.ev), 7 words | P0 DIN, P1 unused | One color component, MSB first |
| B | [UART exchange](uart-exchange.ev), 11 words | P2 TX, P3 RX | One preloaded reply, LSB first |

The payload consists of 64 rows. Both lanes use the same instruction set.
Each reaches HALT and starts its next row independently. A conventional
one-byte launch would require the host to intervene between color bytes.
Here the last low pulse in each byte takes 38 clocks in STEP and one in
HALT. The next bit begins immediately, so the 512-bit LED stream has no
inter-byte gaps. The UART can wait, resume and even fail without changing
any of those edges.

## Run the pin test

From the project root with Node.js 22, Icarus Verilog and VVP on PATH, run
the first command. The other commands export the same checked programs
for the host as little-endian binaries, hex images and listings.

```sh
node protocols/burst/test.js
node ev.js compact protocols/burst/rgbw.ev out/rgbw
node ev.js compact protocols/burst/uart-exchange.ev out/uart-exchange
```

To test a routed functional netlist, use the matching CMOS5L cell models.

```sh
node protocols/burst/test.js /path/to/tt_um_easyverify.v /path/to/ihp-sg13cmos5l/libs.ref
```

The [bench](tb_streams.v) uploads firmware and data over the public pins.
It checks output enables, both transmitted waveforms and status on every
execution clock. It reads the completion counts and all 128 result slots.
There are three distinct data sequences for LED, UART TX and UART RX.
UART start bits arrive 600 to 610 clocks apart, starting at clock 47.

| Case | Clock count through DONE | LED pixels | Valid UART receive bytes |
|---|---:|---:|---:|
| Normal traffic | 38,741 | 16 | 64 |
| Low stop bit on byte 14 | 38,400 | 16 | 13 |

At a nominal 60 MHz the LED data takes 640 µs. The UART completes after
645.68 µs, so the two schedules overlap for 38,400 clocks. Their separate
execution lengths would total 77,141 clocks. These counts exclude upload,
readback and initial and final low intervals. DONE occurs after checking
the center of the final UART stop bit. Let the line remain high for the
rest of the stop bit. A second launch reuses both payloads and injects a
bad stop bit. The failed exchange releases TX. Earlier bytes remain
readable and this test checks that later slots read zero.

## How the wire timing works

The [SK6812RGBW Rev. 01 data sheet](https://cdn-shop.adafruit.com/product-files/2757/p2757_SK6812RGBW_REV01.pdf)
specifies timing on page 5 and wire order on page 6. This example uses
R, G, B, W bytes. Reorder payload bytes to match a different strip.
Each 75-clock bit starts high. A zero stays high for 18 clocks (300 ns)
and low for 57 (950 ns). A one stays high for 36 clocks (600 ns) and low
for 39 (650 ns). Both encodings run at 800 kbit/s. The bench holds DIN
low for 100 µs before and after the stream, exceeding the 80 µs reset
interval.

The 8N1 program waits for an idle-high line, then a falling start bit.
With an ideal two-clock synchronizer, TX begins three clocks after the RX
start edge. The program checks start and stop levels at their centers and
samples eight data bits at 60-clock intervals. The reply is already
staged when the request arrives. It cannot depend on the byte still
being received. Each new start may wait up to 65,536 clocks, about
1.09 ms. In this test arrivals vary by whole clocks with a fixed bit
period. This is a digital timing test without analog delay or drift.

## Use with the host

Connect a 1 Mbaud 8N1 peer, hold RX high during setup and arrange for it
to start after launch. Use a common ground, idle-high bias on UART TX and
a pull-down on DIN while its driver is released. Use an appropriate
level shifter between the demo board and the separately powered strip.
Never route a 5 V signal into a 3.3 V board input.

With the exported images and a configured [host](../../host/README.md)
called `dev`, the following replays the test payload. An external peer
must send its own 64 bytes during `run_burst`.

```python
from easyverify import reverse8, sleep_us

with open("out/rgbw.bin", "rb") as a, open("out/uart-exchange.bin", "rb") as b:
    dev.load_pair(a.read(), b.read())
pixels = bytes((73*i + 19) & 255 for i in range(64))
replies = bytes((109*i + 86) & 255 for i in range(64))
dev.load_burst(pixels, replies)
sleep_us(100)
try:
    _, raw = dev.run_burst()
finally:
    sleep_us(100)
received = bytes(reverse8(x) for x in raw)
```

On a timeout, the host raises `BurstFault`. Its `rx_b` contains the valid
prefix in raw bit order. Load new payloads without changing the firmware,
or reuse the same batch by calling `run_burst` again.
