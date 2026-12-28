# Gowin synthesis estimate for the digital Ethernet link

Run `node protocols/ethernet/area.js` from the repository root with Node.js 22 and Yosys on PATH. The script assembles both images into `eth_rom.vh` and synthesizes the full `ev_eth_link` top using `synth_gowin -family gw2a -noiopads`. This includes the two Tiny Tapeout wrappers, their host loaders, the MAC, link monitor and two receive slots. It leaves the tapeout sources untouched.

The printed `out/ethernet-area/run-*` directory contains the inputs, `area.ys`, `area.log`, `ev_eth_link.json` and `stat.json`. To rerun the captured design, run `yosys -s area.ys` there. The Node command also checks the mapped memory ports.

## Example with Yosys 0.66+228, revision 95b5e4360

| Mapped resource | Count | Tang Nano 20K capacity |
|---|---:|---:|
| Direct LUT1 through LUT4 cells | 1,404 | 20,736 LUT4 sites |
| Flip-flops | 726 | 15,552 |
| Block SRAM | 6 | 46 |
| ALU | 512 | Shared logic |
| RAM16SDP4 | 19 | Shared logic |
| Wide LUT multiplexers | 260 | Shared logic |

The [Sipeed board specifications](https://wiki.sipeed.com/hardware/en/tang/tang-nano-20k/nano-20k.html) give the GW2AR-18 capacities. The direct LUT count excludes ALU and distributed RAM primitives, so its ratio to available LUT sites understates total logic use. Packing, routing, a clock source, board I/O, analog circuitry and timing at 60 MHz remain outside this estimate.

This build maps four program memories to SDPX9B and the 4,096-byte receive buffer to two DPB blocks, each 4 bits wide. Yosys reports out-of-range selections in its own `gowin/brams_map.v` when adapting narrow DPB ports. The script keeps those warnings visible, checks the active write bits for undefined connections and verifies that unused high output bits drive no loads. These are structural checks only.
