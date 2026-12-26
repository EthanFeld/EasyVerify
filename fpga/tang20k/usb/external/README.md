# External USB low-speed lab fixture

**Status at build ext03** - digital pin simulation and Gowin place and route
passed. No physical enumeration was measured in this build. This is a separate
top from the [internal host bench](..). It removes the scripted host and
connects the same [link](../link.sv) to a second USB data cable. Two copies of
the tapeout wrapper execute the receive and transmit programs. The FPGA
[companion](../control.md) supplies the endpoint logic.

## A lost ACK fixed in one firmware word

The original receiver waits for the first K while already running.
This adapter observes K and then launches the receiver. Those extra
clocks put the sample later in each cell. In the digital pin model,
shorten the host bit period by 0.4% and the original program misses
the second packet. The expected ACK never arrives.

[The fixture](sim.js) shortens the initial STEP from 18 clocks to 15.
It checks that only word 1 changes in the 58-word image and reruns
the original timing failure as a negative control. The serializer,
endpoint controller and frozen ASIC sources are unchanged. The
[internal FPGA capture](..) used the original sampling delay.

The revised receiver passed the same 113 packets at each of five
host bit periods (663.640, 663.973, 666.700, 669.307 and 669.640 ns).
These are discrete tests from approximately -0.45% to +0.45% around
40 simulated device cycles. They cover host-to-device period offsets.
The test checks replies against the device clock. It does not establish
a continuous tolerance range, clock recovery or electrical compliance.

## Wiring a bench sample

Use a Tang Nano 20K matching the [Sipeed schematic, sheets 2, 5 and 7](https://dl.sipeed.com/fileList/TANG/Nano_20K/2_Schematic/Tang_Nano_20K_3921_Schematics.pdf).
The normal USB-C connector goes to the board debugger. Use a separate
labeled USB 2.0 device breakout and short leads. Disconnect all power first.
Leave the LCD connector and any other loads on pins 29–31 disconnected.
The identifiers below are silkscreen GPIO numbers, with header positions
shown separately.

| USB breakout | FPGA header | Connection |
|---|---|---|
| D+ | GPIO 29, J6 position 12 | One 27 Ω series resistor near the FPGA |
| D− | GPIO 30, J6 position 13 | A second 27 Ω series resistor near the FPGA |
| Same D− node on the breakout side | GPIO 31, J6 position 14 | 1.5 kΩ resistor for a switched low-speed pull-up |
| GND | GND, J6 position 20 | Common ground |
| VBUS / 5 V | None | Leave isolated and insulated |

Never connect VBUS to a GPIO or either board power rail. The ordinary
debugger cable powers the board. Check continuity and the resistor values
before applying power. The three signal pads are 3.3 V GPIOs. This fixture
does not include a USB transceiver, VBUS sensing or additional ESD
protection. Line impedance, slew, threshold margins and timing on physical
wires are unverified. Use a protected development hub on a controlled bench.
The operator must detach before the upstream port loses power. The shared
[1209:0001 test ID](https://pid.codes/1209/0001/) is for in-house testing only.

1. Keep the second cable disconnected from the host. Power and load the
   external image into volatile SRAM over the normal debugger with both
   buttons released. The build command below never programs the board.
2. Wait for LED0. Confirm that the secondary USB port is powered and attach
   the data cable. Press and **hold S1** to enable. Releasing S1 disconnects
   the pull-up and releases both drivers. S1 is the active-high button on
   pin 88. The design requires stable release and then stable press, about
   8.7 ms each at 60 MHz.
3. While attached, LED1 indicates enable. LED2 and LED3 latch a bus reset
   and reception of a SETUP PID respectively. LED4 means a nonzero address
   was accepted and LED5 means the host selected configuration 1. Confirm
   the descriptor and product string on the host. A vendor interface can
   remain unconfigured if no driver binds.
4. Release S1 before disconnecting the second cable. Unplug the data cable
   before power cycling, reprogramming or moving wires.

## Reproduce

From the repository root run `node fpga/tang20k/usb/external/sim.js`.
The [test](tb_external.sv) uses a 60 MHz PLL stand-in, a shortened
button filter and an accelerated reset. A separate timed host drives
resolved pads with simulated pull resistors. It compares every response
cell including SYNC, stuffing and EOP against the [host vectors](../host.js).
It also checks for high impedance at startup and after detach, ignores
a short press, detects drive overlap, and checks address and configuration.

On Windows with Gowin Education installed, run

```powershell
& .\fpga\tang20k\usb\external\build.ps1 -Tag myexternal
```

Use a fresh tag for each build. The script runs simulation first and checks
part, critical pin assignments and timing. Outputs appear under
`out/tang-usb-ext/<tag>/` including `trace.txt`, `inputs.json`,
`console.txt` and `impl/pnr/external.fs`.

[Recorded build](build.json) — 113 host packets, 54 device replies and
59 silent slots per period in simulation. The routed FPGA image occupied 1,339 logic
units, 794 registers and two BSRAMs. Gowin reported 97.146 MHz estimated
maximum for the 60 MHz clock, +6.373 ns setup and +0.077 ns hold. It
reported generic routing for the 27 MHz PLL input (PR1014). The compiler
removed each unused second lane and warned about truncation in the
six-bit modulo-40 counter, whose increment only executes below 39.
The USB pins are asynchronous. Core timing does not certify cable timing.
