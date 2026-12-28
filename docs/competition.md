# Jane Street competition checklist

The [organizer's rules and FAQ](https://blog.janestreet.com/protocol-emulator-asic-competition/) and [Tiny Tapeout overview](https://tinytapeout.com/competitions/jane-street-tt-protocol-emulator/) specify a January 18, 2027 deadline at 11:59 pm Anywhere on Earth. That is January 19 at 6:59 am in New York. The organizer says the submission form was sent to registered entrants by email. One entry is allowed per team.

| Requirement or judging consideration | Evidence | Status |
|---|---|---|
| Reprogrammable after fabrication | Host-writable A and B stores, pin-level upload, firmware-only protocol changes, separate clocks counted by each program on one shared clock | Implemented and simulated |
| IHP SG13CMOS5L through Tiny Tapeout | 8×4, 60 MHz target, 24 digital pins, no analog macros, synchronous reset and reload, [metadata](../info.yaml) | Configured |
| Public, open-source repository | [EthanFeld/EasyVerify](https://github.com/EthanFeld/EasyVerify), [Apache License 2.0](../LICENSE), [attribution](../NOTICE) | Published |
| RTL, tests and pinout | [Sources](../src), [wrapper bench](../test/test.py), [datasheet](info.md), [verification write-up](verification.md) | Included |
| ISA, toolchain and programs | [ISA](../DESIGN.md), [assembler](../ev.js), [image index](../protocols/images/manifest.json), [host](../host) | Included |
| AI use explained | [Methods and limitations](verification.md) | Included |
| GDS and official precheck | [Tiny Tapeout jobs](../.github/workflows/gds.yaml) | [Frozen design passed](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056). Check the final commit before submitting |
| Gate-level simulation, recommended | [Local mapped evidence](../results/cmos5l.json), official GL job | [Routed functional comparisons](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339035) and [propagation-delay replay](../timing) |
| Optional demo | [Three-minute walkthrough](../demo/showcase), [one-bit experiment](../demo/proof) and [workbench](../demo/EasyVerify.html) | Download and open locally |

## After the hardware freeze

Two new checks use the original compiler and chip RTL. The
[translation proof](../formal/translation) checks source against emitted
bytes and connects the instruction semantics to the loader and core.
The [101-case decoder trial](../challenge/sigrok) uses 45 different
first-stage decoders. A [standalone viewer](../demo/sigrok) includes
the pin traces, decoded annotations and firmware for every example.

The [second firmware trial](../challenge/blind) used a separate author
and pin judge. Recheck the [154-case hardware run](../fpga/tang20k/blind)
and [USB control transfers](../fpga/tang20k/usb) offline with Node 22.
Both use internal digital peers on the Tang Nano 20K.

Read the [submission](submission.md). The [preregistered selection](../challenge) changed firmware on a locked design, including the compiler and checker. All twelve selected operations passed their pin tests. The [USB experiment](../protocols/usb) adds two fixed IN transactions on paired chip instances. The [live UART bridge](../protocols/bridge) computes responses to arbitrary incoming bits. A [Tang Nano 20K hardware run](../fpga/tang20k) checks the clean exchange and two injected faults. The [ULX3S build](../fpga) also routes at 60 MHz.

In the [streaming USB experiment](../protocols/usb/live), changing TX
data changes the packet and the hardware executes the stuffing decisions
in firmware. The [second Tang Nano capture](../fpga/tang20k/cluster)
uses the same core for a real external UART and two concurrent voting
trees. The [end-to-end proof](../cluster/fabric/endtoend) applies to a
smaller, independently clocked configuration.

The [shared UART](../cluster/route/bus) pairs a request program with
an independent transmitter on each sensor. The [hardware replay](../demo/grants)
shows why three observations can help when a grant wire is corrupted.
This application and its [service guarantees](../cluster/route) use
external scheduling on the same frozen chip interface.

## Where the programmability shows

**Start with [the autonomous two-stream test](../protocols/burst/README.md).** The design spends its additional area on two TX and two RX banks, each 64 bytes deep. With 18 program words across both engines, one launch produces a 16-pixel RGBW stream and 64 simultaneous UART exchanges. The LED output keeps its exact bit period when a bad stop bit ends the UART program on frame 14. The host can inspect all completed bytes without disturbing that timing. Run `node protocols/burst/test.js`.

1. **Change roles.** Two instances of the same chip exchange SPI bytes. One generates SCLK and the other waits on it. The latter is an [18-word program](../protocols/target/spi-target-mode0.ev) that uses the same WAIT as the UART receiver. Run `node protocols/target/test.js` to try the two roles at different local clock rates.
2. **Run unrelated protocols together.** The [mixed test](../rtl/tb_mixed.v) uses all 64 words of one lane to read an I2C register. A ten-word program receives UART on the other. Neither the I2C clock stretch nor a fault changes the other lane's schedule. Run `node test/release.js` to check this with the lane assignments swapped as well.
3. **Fit a program that initially exceeds the memory budget.** The [verification report](verification.md) follows a 151-word trace down to nine words and shows a different case where a one-bit change survived the public examples. Matching the visible examples alone would have missed it.

The original Manchester challenge transmits a 256-bit prefix. A separate
[digital 10BASE-T link](../protocols/ethernet) uses the unchanged public
interface for runtime encoding and clock recovery. Companion RTL supplies
the MAC and buffering. The [USB control bench](../fpga/tang20k/usb)
reaches configuration 1. Both demonstrations keep the physical network
and peripheral cables outside the test.

## Area and sign-off

| Revision | IHP cells before placement | Local mapped cell area | Capability |
|---|---:|---:|---|
| Two engines, shared TX | 13,163 | 333,104 µm² | One transaction per lane |
| Two engines, autonomous bursts | 18,441 | 510,290 µm² | 64 rows per lane with 128 TX and 128 RX bytes across both lanes |

The additional 177,186 µm² buys independent transmit data, receive history and local sequencing. The clock target and 8×4 envelope are unchanged. [Routed measurements and tests](https://github.com/EthanFeld/EasyVerify/tree/layout-audit) give utilization, slack and checks for each tested revision.

The [CMOS5L 8×4 outline](https://github.com/TinyTapeout/tt-support-tools/blob/18d837117bb87eb958fb0bd8702b498aed1652f7/tech/ihp-sg13cmos5l/tile_sizes.yaml) measures 1,724.16 × 710.64 µm. The usable core is smaller and the physical flow adds cells for clock distribution, buffering and hold repair. The 60 MHz target corresponds to a 16.666 ns constraint.

To reproduce the estimate, use the [IHP PDK source revision](https://github.com/IHP-GmbH/IHP-Open-PDK/tree/e73adb4045731ddec21634146d536380057f6a26/ihp-sg13cmos5l/libs.ref/sg13cmos5l_stdcell). Pass its standard-cell directory to `node test/map.js /path/to/sg13cmos5l_stdcell`. The JSON [results](../results/cmos5l.json) identify each input blob. The raw cell models require an Icarus version that supports the delayed input nets. The Windows Icarus 12 development build failed the reset test. All three mapped benches passed under Icarus 14 with unchanged library files. The clock target passed to ABC is an optimization constraint. There is no extracted timing result in this estimate.

## Frozen hardware used by the firmware experiments

The [official build](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056) at `e6abe64` passed GDS, precheck and the gate-level test. Routing, Magic DRC and LVS reported zero errors. Utilization reached 65.787%. The [electrical audit](https://github.com/EthanFeld/EasyVerify/actions/runs/51745339042) found no slew or capacitance violations. Buffer `fanout1213` still drives eight logic loads plus one antenna cell against the target of eight.

| Process, supply and temperature | Setup | Hold |
|---|---:|---:|
| Fast, 1.32 V, −40 °C | +8.312 ns | +0.085 ns |
| Typical, 1.20 V, 25 °C | +7.532 ns | +0.263 ns |
| Slow, 1.08 V, 125 °C | +4.156 ns | +0.570 ns |

## Earlier layouts before burst memory

Tiny Tapeout [run 51646662291](https://github.com/EthanFeld/EasyVerify/actions/runs/51646662291) for [2955e4d](https://github.com/EthanFeld/EasyVerify/tree/2955e4d08ad27aa992e5bcfb159c1f63a9f24b8e) passed GDS, precheck and gate-level simulation. It used 40.04% of the core area. The detailed router reported zero design-rule errors. The 16.666 ns constraint yielded these worst slacks in nanoseconds.

| Process, supply and temperature | Setup | Hold |
|---|---:|---:|
| Fast, 1.32 V, −40 °C | +8.845 | +0.081 |
| Typical, 1.20 V, 25 °C | +7.198 | +0.322 |
| Slow, 1.08 V, 125 °C | +1.900 | +0.673 |

The [electrical report](https://github.com/EthanFeld/EasyVerify/actions/runs/51669770922) shows a separate load issue. The smallest buffer on net690 drove eight inputs over 1.461 mm of total wire. Extracted load reached 0.3134 pF versus a 0.3000 pF limit. Ten nets exceeded the fanout target of eight. Four belong to the clock tree and six include antenna protection cells. These warnings should be reviewed even when the official checks pass.

The [first repair experiment](https://github.com/EthanFeld/EasyVerify/actions/runs/51655747755) enabled global-route repair with a 20% capacitance margin. The resizer changed no cells and the extracted load stayed the same. The [350 µm repair experiment](https://github.com/EthanFeld/EasyVerify/actions/runs/51669989237) at `8be93a1` removed the capacitance violation and six fanout warnings. Four clock buffers remained over the fanout target. Worst setup was +3.304 ns, hold +0.066 ns and core utilization 40.70%. Both of these runs predate the autonomous buffers.

## Final checks

1. Verify that the intended revision is visible without authentication. Check the [GDS workflow](https://github.com/EthanFeld/easyverify/actions/workflows/gds.yaml), the docs and verification jobs for that same revision. Inspect the submission artifact, precheck, netlist test, layout and timing reports.
2. If routing or timing fails, fix the specific reported constraint. A slower target requires adjusted firmware timing. Keep the pin map, configuration and test expectations synchronized. The [local hardening guide](https://tinytapeout.com/guides/local-hardening/) describes a Linux or container alternative.
3. Submit the public repository link through the organizer's form. The repository and workflow runs do not enter the competition automatically. Do not commit registration details or a private form URL.
