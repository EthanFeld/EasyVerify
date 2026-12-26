# Check an image before loading it

[analyze.js](analyze.js) reads the packed words that the device will execute.
It needs Node.js and the repository's instruction decoder. From the project
root, this example inspects a UART receiver assigned to lane B.

```js
const {readFileSync} = require('node:fs');
const {analyze} = require('./sdk/analyze');
const bytes = readFileSync('protocols/images/uart-rx-115200.bin');
const words = Array.from({length: bytes.length / 4}, (_, i) => bytes.readUInt32LE(4*i));
const report = analyze(words, {paired: true, lane: 1, clockHz: 60000000});
console.log(report.pins.read, report.timing);
console.table(report.warnings);
```

The UART receiver reads **physical P3**. A successful row takes 4,952
through 136,022 clocks. A WAIT timeout can terminate the row as early as
clock 262 or as late as clock 136,021. Even though the first two WAITs
each allow 65,536 clocks, a short start-bit check can fail much sooner.

## Fields

Both `validateImage(words, {paired, lane})` and `analyze(words, options)`
accept an array of 1 to 64 unsigned 32-bit numbers. Validation throws on a
malformed image, invalid repeat or branch, missing final HALT, or illegal
paired pin use, including in unreachable code. The validator returns
nothing on success. The analyzer returns a JSON-compatible report.
Defaults are single mode, lane 0 and a 60 MHz clock. Lane 1 requires paired
mode, and maps local pins 0 and 1 to physical pins 2 and 3.

| Field | Meaning |
|---|---|
| `words`, `freeWords` | Stored instruction count and space left in the lane |
| `reachable`, `unreachable` | Zero-based instruction addresses reachable or unreachable from PC 0 |
| `cyclePcs` | Addresses on a reachable branch cycle. A bounded hardware repeat alone adds no cycle here. |
| `repeats` | First and closing addresses and total trips of each reachable hardware repeat |
| `waits` | Physical pin, required level, inclusive limit and timeout bounds per reachable WAIT |
| `pins` | Sorted physical pin numbers by possible use. Read covers sample, wait and branch. Drive covers literal, LSB, MSB and open drain. TX includes open drain because a TX bit controls its driver. Held lists possible active drivers after HALT. |
| `timing.bounded` | True if every sequence of synchronized inputs terminates the row |
| `timing.halt` | Earliest and latest successful completion, including the HALT clock |
| `timing.timeout` | Earliest and latest fault completion including the unsuccessful deadline clock. Null if no WAIT can execute. |
| `warnings` | Advisory records with a code, message and affected instruction addresses |

Each timing range gives `minCycles`, `maxCycles`, `minUs` and `maxUs`.
A null maximum means that outcome can be delayed arbitrarily long. A
WAIT reached only before a branch cycle can have a finite timeout bound
even when successful completion has no upper bound. A range gives extrema.
Some intermediate durations may be impossible.

## Interpreting warnings

- `unreachable` identifies words that still consume program memory.
- `branch-cycle` calls for a host deadline or an additional constraint on the peer.
- `wait-timeout` identifies instructions that can discard a partial row. A match on the last tick still succeeds.
- `halt-drives` flags outputs that can remain active at HALT. A UART transmitter can legitimately hold its idle level. A shared wire may need an explicit release STEP.

The analysis models a single invocation starting with released pads. In a
burst, HALT keeps pad latches across rows. Add up the per-row timing bounds
for a lane and account for the slower of two simultaneously launched lanes.
Host commands, external propagation and pin synchronization are outside
the cycle count. Input bits are free to vary at every synchronized tick,
including on driven pins. Board wiring or peer rules may narrow the ranges.
No assertion about a peer, electrical contention or protocol correctness
follows from image validation alone.

Run `node sdk/test-analyze.js` for exhaustive small traces, packaged protocol
images, malformed programs, branch cycles and quorum firmware. Add
`--host` to compare the JS and Python validators on every single-bit
variation of the packaged images in both modes. This optional check uses
`python3` or the interpreter named by the `PYTHON` environment variable.
