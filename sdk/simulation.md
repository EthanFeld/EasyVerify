# Simulate a burst and inspect the pins

[simulate.js](simulate.js) runs the packed firmware for one or two lanes in Node.js.
It starts at the first instruction after RUN. The loader, host transaction time
and physical clock distribution are outside this model.

From the repository root, run this JavaScript with Node.js 22.

```js
const fs = require('node:fs')
const {compact} = require('./ev')
const {simulate, vcd} = require('./sdk/simulate')

const images = ['tx', 'rx'].map(direction => {
  const file = 'protocols/serial/uart-' + direction + '-115200.ev'
  return compact(fs.readFileSync(file, 'utf8')).words
})
const data = [...Buffer.from('EasyVerify'), 0, 255]
const burst = {
  images,
  tx: [data, data.map(() => 0)],
  inputs: [[0, 8]],
  links: [{from: 0, to: 3, delay: 3}]
}
const run = simulate(burst)
const reverse = x => parseInt(x.toString(2).padStart(8, '0').split('').reverse().join(''), 2)
console.log(Buffer.from(run.lanes[1].rx.map(reverse)))
console.log(run.lanes.map(l => l.cycles))
fs.mkdirSync('out', {recursive: true})
fs.writeFileSync('out/uart.vcd', vcd(run, 60000000))
console.log(simulate({...burst, links: []}).lanes[1])
```

The transmitter finishes after 68,784 clocks. The receiver finishes after
68,527 clocks with the original message after bit reversal. Removing the
wire leaves P3 high. Lane B times out at PC 1 after 65,537 clocks with no
committed bytes. Lane A still finishes every row.

## Inputs to simulate

| Option | Meaning |
|---|---|
| `images` | One or two arrays of 1–64 unsigned 32-bit words. Each image must pass the [host checks](analyze.js). |
| `tx` | One array of 1–64 integer bytes per image. All lanes have equal row counts. |
| `inputs` | Optional strictly increasing `[tick, pins]` changes. The physical 4-bit input starts at zero and holds its value until another change. Tick zero is the first execution clock. |
| `links` | Optional directed `{from, to, delay}` records. Source and destination are distinct physical pins P0 through P3. Delay is a positive whole number of clocks. |
| `limit` | Whole-burst execution bound, 1–10,000,000 clocks. Default 1,000,000. |
| `trace` | Set to `false` for results only. Default `true`. |

Inputs are already synchronized. A link replaces its destination bit with
the source drive from `delay` clocks earlier. Before the first delayed drive
and while the delayed source is released, the destination uses the current
input level. Three clocks model the direct wrapper loopback in the example.
Driving a destination locally or assigning two links to one destination is
an error. These links model one-way digital signals. They do not resolve
shared open-drain buses, analog bias, noise or metastability.

A single lane owns P0–P3. With two lanes, local P0/P1 on A use physical
P0/P1, while local P0/P1 on B use P2/P3. Lanes advance independently.
HALT commits the current RX byte and holds drive values and enables.
A chained row begins on the next tick with RX cleared and fresh TX.
WAIT samples through its final clock inclusively. A timeout releases only
the affected lane's pins, omits its unfinished RX byte and stops that lane.

## Results and trace

`cycles` counts through the final HALT or timeout across both lanes. Each
entry in `lanes` records committed raw `rx` bytes, `fault`, that lane's
`cycles`, the final zero-based `row` and `pc`, and its `issued` instruction
count. On a firmware timeout, inspect the successful prefix and the failing
row. Exceeding the host simulation bound instead throws an error containing
a running lane, row and PC.

`trace` holds changes only. At each event, `tick` identifies the first clock
with that state. `pins` gives the synchronized inputs consumed on that edge.
`value` and `oe` give physical drive latches after that edge. Each event's
`lanes` list identifies the executing `pc` and `row`, resulting `tx` and
`rx` registers, `done` and `fault`. At HALT the event preserves the retired
row's register values. On the next clock the trace follows the new row.

After 100,000 change events, simulation continues with `traceTruncated`
set to true. `vcd(result, clockHz)` requires a complete trace and accepts
a clock frequency of 1–4,294,967,295 Hz. The file includes a resolved
`drive` vector with high-impedance bits, physical pin signals and a scope
for each active lane. It rounds each absolute edge to picoseconds to avoid
cumulative drift.

## Reproduce

```sh
node sdk/test-simulate.js
node sdk/test-simulate.js --rtl
```

The first command includes differential checks against the existing
[interpreter](../lib/sim.js). The optional second command uses Icarus Verilog
and VVP to load the two UART images through the public wrapper pins. It
compares status, output values and enables for 137,568 execution clocks
across connected and disconnected runs, then checks every RX result.
