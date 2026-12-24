# Jane Street competition checklist

The [organizer's rules and FAQ](https://blog.janestreet.com/protocol-emulator-asic-competition/) and [Tiny Tapeout overview](https://tinytapeout.com/competitions/jane-street-tt-protocol-emulator/) specify a January 18, 2027 deadline at 11:59 pm Anywhere on Earth. That is January 19 at 6:59 am in New York. The organizer says the submission form was sent to registered entrants by email. One entry is allowed per team.

| Requirement or judging consideration | Evidence | Status |
|---|---|---|
| Reprogrammable after fabrication | Host-writable A and B stores, pin-level upload, firmware-only protocol changes, separate clocks counted by each program on one shared clock | Implemented and simulated |
| IHP SG13CMOS5L through Tiny Tapeout | 8×4, 60 MHz target, 24 digital pins, no analog macros, synchronous reset and reload, [metadata](../info.yaml) | Configured |
| Public, open-source repository | [Apache License 2.0](../LICENSE), [attribution](../NOTICE) | Verify access at the submitted commit |
| RTL, tests and pinout | [Sources](../src), [wrapper bench](../test/test.py), [datasheet](info.md), [verification write-up](verification.md) | Included |
| ISA, toolchain and programs | [ISA](../DESIGN.md), [assembler](../ev.js), [image index](../protocols/images/manifest.json), [host](../host) | Included |
| AI use explained | [Methods and limitations](verification.md) | Included |
| GDS and official precheck | [Tiny Tapeout jobs](../.github/workflows/gds.yaml) | Require green GDS and precheck at the submitted revision |
| Gate-level simulation, recommended | [Local mapped evidence](../results/cmos5l.json), official GL job | Local functional models passed. Verify routed netlist separately. |
| Optional demo | [Offline workbench](../demo/EasyVerify.html) | Download and open locally |

The judges emphasize flexibility and clarity. The submission demonstrates an externally timed synchronous link, independent asynchronous receive and transmit, a bus with stretch and acknowledgments, a TAP state machine and pulse-width color encoding. USB and Ethernet are optional stretch goals and are outside this implementation. No protocol has a mandated clock rate.

## Area and sign-off

The previous single-lane mapping used 176,026 µm². The two-lane top mapped to 13,163 standard cells totaling 333,104 µm², or 33.25% of a nominal 32 × 202 × 155 µm tile allocation. The increase buys a second program store and independent control flow. The denominator is a tile estimate, not usable placement area. The 60 MHz target corresponds to a 16.666 ns constraint. Do not infer timing closure, pad speed or routability from the cell count.

To reproduce the estimate, use the [IHP PDK source revision](https://github.com/IHP-GmbH/IHP-Open-PDK/tree/e73adb4045731ddec21634146d536380057f6a26/ihp-sg13cmos5l/libs.ref/sg13cmos5l_stdcell). Pass its standard-cell directory to `node test/map.js /path/to/sg13cmos5l_stdcell`. The JSON [results](../results/cmos5l.json) identify each input blob. The raw cell models require an Icarus version that supports the delayed input nets. The Windows Icarus 12 development build failed the reset test. Both mapped benches passed under Icarus 14 with unchanged library files. The clock target passed to ABC is an optimization constraint. There is no extracted timing result in this estimate.

## Final checks

1. Verify that the intended revision is visible without authentication. Check the [GDS workflow](https://github.com/EthanFeld/easyverify/actions/workflows/gds.yaml), the docs and verification jobs for that same revision. Inspect the submission artifact, precheck, netlist test, layout and timing reports.
2. If routing or timing fails, fix the specific reported constraint. A slower target requires adjusted firmware timing. Keep the pin map, configuration and test expectations synchronized. The [local hardening guide](https://tinytapeout.com/guides/local-hardening/) describes a Linux or container alternative.
3. Submit the public repository link through the organizer's form. The repository and workflow runs do not enter the competition automatically. Do not commit registration details or a private form URL.
