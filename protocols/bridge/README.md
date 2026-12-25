# A two-way 1 Mbaud UART bridge

Each lane changes a byte **as it arrives**. The outgoing start edge follows
the incoming start by 33 clocks (550 ns at 60 MHz), before the first input
data bit has arrived. Each subsequent bit follows by the same 33 clocks.
With 8N1 framing this supports continuous 100,000 bytes/s in each direction
for a batch of 64 bytes. Both directions can start and stop independently.
The host stages optional masks and can read the original bytes afterwards.
It never has to know the incoming data in advance.

Connect the left peer's TX to P1 and its RX to P2. Connect the right
peer's TX to P3 and its RX to P0. Provide an idle-high bias for released
TX lines. Both peers use 8N1, one stop bit, least significant bit first.

| Firmware | Wire result given input x and staged byte m | Words |
|---|---|---:|
| `echo` | x | 43 |
| `xor20` | x XOR 0x20 | 43 |
| `and` | x AND m | 43 |
| `or` | x OR m | 43 |

The [generator](index.js) takes an optional compile-time `invert` byte
and a `combine` operation (`none`, `and` or `or`). It first XORs the input
with the fixed byte. AND and OR then use a separate runtime mask per row.
For example, use `bridge({invert:0xff, combine:'and'})` to invert the byte
and clear selected bits.

## Run and reproduce

```sh
node protocols/bridge/test.js
node protocols/bridge/index.js build/bridge
```

The first command needs Node.js and Icarus Verilog. The second exports
assembly, listings, hex and little-endian binaries. To run the same bench
with a routed functional netlist, append the top-level Verilog path and
matching CMOS5L `libs.ref` directory to the first command.

Use the [paired burst loader](../../rtl/README.md#autonomous-bursts).
Load one program per lane, stage alternating A and B mask bytes (arbitrary
for echo and fixed XOR), then RUN. Both peers should be idle high at launch.
Each lane expects one frame per staged row. Read the committed counts and
reverse the bits in each RX byte. A timeout releases the affected output,
keeps earlier rows, and allows the other lane to finish.

## How timing stays independent of data

WAIT checks the center of the start bit. A 59-clock STEP drives the
outgoing start. A one-clock BRANCH then decides the first data bit from
the synchronized input. Two groups of instructions handle incoming low
and high bits. Each group either falls through on another bit at the
same level or branches to the opposite group. Both routes use a 59-clock
STEP plus a one-clock decision. No extra pin or feedback wire is required.

For AND, an incoming zero selects literal zero and a one selects the
current mask bit. For OR, an incoming one selects literal one and a zero
selects the mask bit. Each STEP captures the original input and rotates
the mask right. A final WAIT checks the stop bit before committing the row.

## Test evidence and boundaries

- The [software sweep](test.js) checks all 262,144 combinations of the
  four firmware images, 256 input bytes and 256 TX bytes. It compares
  every drive clock and enable, completion time and final RX for one
  ideal synchronized frame per case.
- The [RTL bench](tb_bridge.v) uses only public pins. Across eight clean
  paired launches it checks 1,024 frames, covering all 256 input bytes
  under each transform. Lane A gets back-to-back frames. Lane B gets
  reproducible pseudorandom gaps of 0–66 additional clocks. The same row
  masks are reused while input bytes change between launches.
- A low stop bit on lane A's 14th frame leaves 13 valid rows while lane B
  completes all 64. A ten-clock false start and a missing start cause
  independent faults. The next launch succeeds without reloading.

These tests use 60 clocks per bit. They assume RX stays stable for the
branch decision and the RX sample one clock later. They do not establish
an oscillator-drift or noise budget. This is a cut-through relay. A late
framing error cannot retract bits already forwarded. DONE can precede the
end of the outgoing stop bit, so allow a full bit time before changing
the output. A batch ends after 64 rows at most and cannot refill in flight.
