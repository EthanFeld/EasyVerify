# Two copies of EasyVerify on one FPGA

The board experiment loads one USB host and one USB device, exchanges a
known byte, then checks two deliberate faults. It loops automatically.
Both copies use the unmodified [tapeout sources](../src). A sequencer
uses only the public loader pins. There is no firmware preload into the
cores or special debug connection. All traffic stays on the FPGA.

The [Tang Nano 20K hardware run](tang20k) includes the serial capture,
independent packet checker and Gowin build. The same [sequencer](probe.v)
drives both board targets.

## Build and test on ECP5

```sh
node fpga/build.js
node fpga/build.js --route
```

The first command needs Node 22, Icarus Verilog and VVP. It rebuilds a
494-command ROM from the [USB compiler](../protocols/usb), then simulates
the experiment at the PLL output clock. The test checks nine transactions,
injection duration, recovery and status LEDs. The second command also needs
Yosys, ecppll, nextpnr-ecp5 and ecppack. It writes the synthesis log,
placement report, configuration and **board.bit** under `out/ulx3s`.
It does not connect to or program a board.

The target is an **ULX3S 25F**, CABGA381, speed grade 6. The
[pin assignments](ulx3s.lpf) use the [ULX3S v2.x / v3.0.x constraints](https://github.com/emard/ulx3s/blob/master/doc/constraints/ulx3s_v20.lpf).
The 25 MHz oscillator on G2 feeds a 60 MHz PLL. Eight sampled lock
indications hold the experiment in reset during startup. Verify board
revision and connector use before programming. Probe pins are digital
logic-analyzer outputs. Do not connect them to a USB cable.

## What to observe

| Test | Host drive clocks | Device drive clocks | Expected result |
|---|---:|---:|---|
| Clean IN, DATA0, ACK | 2,160 | 1,800 | Both finish without a fault |
| Change request symbol 10 at the device | 1,400 | 0 | Device rejects, host times out |
| Change response symbol 20 at the host | 1,400 | 1,800 | Host rejects and withholds ACK |

LEDs 0, 1 and 2 latch the three passes. LED 5 asserts after all pass. LED 6
latches a failure and stops the sequence. LEDs 3 and 4 show the current
test, and LED 7 is a heartbeat. Each run checks both status bytes, bus
ownership and the number of driven clocks. The separate [USB test](../protocols/usb/test.js)
does the packet decoding.

| Header pair | GP signal | GN signal |
|---|---|---|
| 0 | Digital D+ | Digital D− |
| 1 | Host transmitting | Device transmitting |
| 2 | Request corruption | Reply corruption |
| 3 | Check pulse | Latched failure |

## Measured by the tools

The two-chip design routed at a reported **66.09 MHz** maximum for a 60 MHz
target with seed 42, using 2,027 TRELLIS_COMB, 486 TRELLIS_FF and 5 DP16KD
blocks. This run used Yosys 0.66+228 (95b5e4360) and nextpnr-ecp5
0.10-82-g2b560ad0. The build checks the clock constraint and refuses to
package a failing route. This is a board-specific timing estimate and RTL
simulation of the experiment. The ULX3S has not been tested physically.
The PLL and board signal integrity are outside the simulation.
