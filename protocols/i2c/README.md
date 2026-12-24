# I²C controller programs

One RUN performs a complete transfer on an otherwise idle, single-controller bus. The example clock is **60 MHz**. P0 is SDA and P1 is SCL. Both need external pull-ups. Output latches stay zero and the enable bits select pull-low or release. P2 and P3 remain released.

| Program at either rate | RUN byte | Transfer | Image |
|---|---|---|---:|
| `write-100.ev`, `write-400.ev` | Payload, e.g. `0x96` | START, address 0x40 + W, ACK, payload, ACK, STOP | 46 words |
| `read-100.ev`, `read-400.ev` | `(address << 1) \| 1`, e.g. `0x81` | START, address + R, ACK, receive one byte, controller NACK, STOP | 38 words |
| `combined-100.ev`, `combined-400.ev` | `address << 1`, e.g. `0x80` | START, address + W, ACK, pointer 0x00, ACK, repeated START, address + R, ACK, receive one byte, controller NACK, STOP | 64 words |

Use a valid seven-bit address and the indicated direction bit. The combined program rotates TX through the write address, reuses the first seven bits for the read address, and releases SDA for the last bit and ACK. The pointer value is part of the program. Check the target's register map before running either write sequence. A read returns RX only when done with fault clear.

## Build and verify

Run from the repository root with Node.js 22. The default test requires no npm packages. The RTL option also requires `iverilog` and `vvp` on PATH.

```sh
node protocols/i2c/build.js
node protocols/i2c/test.js
node protocols/i2c/test.js --rtl --save
```

The first command regenerates the six source files. The second checks the existing files against the generator and runs the independent bus tests. The third runs the same tests plus an Icarus replay subset, then replaces [results.json](results.json). To obtain a loadable word image from one file, use the local compiler from the repository root.

```js
const { readFileSync } = require('node:fs');
const { build, compile } = require('./protocols/i2c/build');
const words = compile(readFileSync('protocols/i2c/combined-400.ev', 'utf8'));
const custom = compile(build({ mode: 'write', khz: 100, address: 0x40 }));
```

Use the host's CLEAR and PUSH commands to load each word low byte first. Issue RUN with the byte in the table. Changing a literal address or register can exceed 64 words, which the compiler rejects. The stock assembler caps branching source at 64 words **before** packing. Use this directory's `compile` for these files. It assembles, optimizes and checks straight-line sections with the stock libraries, then resolves forward `branch 0 1 nack` targets in the compact image. The existing ISA, core, assembler and optimizer are unchanged.

## Errors and timing

- Each target ACK is checked with a branch while SCL is high. On rejection, the program generates STOP, allows the bus-free interval, then uses a one-tick WAIT for SCL low to deliberately signal fault on the now-idle bus. The final NACK sent by the controller after a read is normal.
- A WAIT on either initially stuck line or on any released clock has an inclusive 6,000-cycle deadline by default (100 µs). On expiry the core faults and releases both lines. A held-low clock can prevent STOP. The fault bit alone cannot distinguish these cases. Check the bus before retrying.
- The first sample of a released SCL reaches the core three clocks after its own registered output changes in the ideal two-flop wrapper model. The high interval includes that delay and the successful WAIT tick. RX samples one tick after a successful clock WAIT. Stretching extends the low phase. An ACK branch adds one high clock. Some boundary phases and repeated START take longer than a regular bit.
- The peer delays its SDA changes 24 ticks into the low interval. Controller data transitions occur 20 ticks after falling SCL. A special handoff for pointer 0x00 takes over an already asserted target ACK without changing the bus level.

The timing checks use [NXP UM10204 Rev. 7, Table 11](https://www.nxp.com/docs/en/user-guide/UM10204.pdf#page=44). At 60 MHz the digital limits and chosen regular cell lengths are in core clocks.

| Profile | Minimum period | Minimum low / high | Regular low / high | Minimum data setup | Maximum data or ACK valid delay | START hold / repeated START setup / STOP setup / bus free minima |
|---|---:|---:|---:|---:|---:|---:|
| Standard, 100 kHz | 600 | 282 / 240 | 316 / 284 | 15 | 207 | 240 / 282 / 240 / 282 |
| Fast, 400 kHz | 150 | 78 / 36 | 90 / 60 | 6 | 54 | 36 / 36 / 36 / 78 |

[peer.js](peer.js) derives expected slots from the requested transfer. It resolves the controller and target's open-drain wires, feeding them back through the synchronizer model until every input sample agrees with the resulting outputs. It checks bus edges, ownership, setup/hold, rate, ordering, RX, faults and release. Tests cover every payload byte at both rates, target NACK at each opportunity, stuck lines, distributed stretch, last-tick success and timeout at each clock release. Icarus replays a subset of these synchronized inputs against `ev_core` and compares output values, enables, RX and completion cycle by cycle.

This is a digital simulation. The tests assume a bus already free or statically stuck before RUN. They exclude arbitration, recovery, noise filtering, analog thresholds, rise/fall times, pull-up sizing, clock tolerances, metastability and physical timing closure. Verify pad and board timing for the chosen clock and target.
