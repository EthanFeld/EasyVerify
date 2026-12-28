# Build, test and load an EasyVerify program

Use Node.js 22 from the repository root. The CLI and Node API have no
package dependencies. Python and the HDL tools are optional for the
project workflow.

## First run

```sh
node ev.js doctor
node ev.js init out/uart --template uart
node ev.js run out/uart
node ev.js verify out/uart
```

Open `out/uart/out/easyverify/index.html` locally. The transmitter on
P0 sends `EasyVerify` followed by 00 and FF. The receiver on P3 reads
all twelve bytes. Choose **Disconnected receiver** and **Jump to timeout**.
At clock 65,536 the WAIT at PC 1 expires. The receiver releases its pins
while the transmitter continues through row 11.

To try a failing assertion, change the final byte in lane B's first
expected result from `ff` to `fe` in `out/uart/easyverify.json`. Run
the project again. **Find wrong byte** moves to the commit clock for
the first mismatch. Restore the expectation and rerun before deploying.

| Command | Purpose |
|---|---|
| `init DIR --template NAME` | Copy editable sources and a project file to a new or empty directory. The default is UART. |
| `run [DIR]` | Compile, validate, simulate or prove, then write the results in the project's `out/easyverify` directory. This command never contacts a board. |
| `verify [DIR]` | Read the saved machine words, rerun the checks, and compare the generated files byte for byte. No files are written. |
| `inspect FILE [--lane A\|B] [--clock-hz HZ]` | Show pin use, timing bounds, warnings and the machine listing for a normal .ev, .bin or .hex file. Omit the lane for four-pin mode. |
| `doctor` | Check a known SPI loopback and report the optional local tools. |
| `demo [--contract FILE] [--source FILE] [--image FILE]` | Follow an SPI target from its wire specification through the firmware and RTL proofs to a CMOS5L pin replay. The [guide](../formal/chain) covers the prerequisites, netlist options and recorded run. |
| `demo --replay` | Recheck the default source, binary, recorded pin traces and saved routed comparison with Z3 and Yosys with ABC. Use `demo --routed --check` to rebuild the proof from the archived layout and `demo --check` for a local mapping. |
| `prove SOURCE.ev [IMAGE.bin]` | Check the exact binary or compile a fresh one. Validate source equivalence, the single-lane loader and the core with Yosys, Z3 and Icarus. See [the proof guide](../formal/translation). |

Prefix each command with `node ev.js`. Use `--json` for a single JSON
object on stdout. Check the exit code and `ok`. A failed scenario
returns a report with errors. An invalid input or an unreadable artifact
returns an error string. Existing `build`, `compact`, `check`, `quick` and
`tune` commands keep their original arguments.

## Describe a device

A project directory contains `easyverify.json` and its local assembly
sources. For example, the SPI starter uses [spi.ev](../examples/spi.ev).
This shorter configuration tests two rows.

```json
{
  "format": "easyverify-project-v1",
  "clockHz": 60000000,
  "lanes": [
    {"source": "spi.ev", "tx": "a55a", "rx": "raw"}
  ],
  "scenarios": [
    {
      "name": "MOSI to MISO",
      "links": [{"from": 0, "to": 3, "delay": 3}],
      "expect": [{"rx": "a55a"}]
    }
  ]
}
```

- Use one lane for P0–P3, or two lanes in A then B order. In paired
  mode, local P0 and P1 on B map to physical P2 and P3. Lane images
  contain at most 64 packed words each.
- Give each lane a relative .ev path under the project root, 1–64
  bytes of hex TX and an optional `rx` convention of `raw` or `reverse8`.
  Both lanes need equal TX lengths. Supply placeholder bytes for a
  receive-only program. The clock describes the firmware's intended
  operating frequency. Changing it does not retime the program.
- Every scenario starts the same batch from reset execution state.
  `inputs` is a list of increasing `[clock, physicalPinNibble]` changes.
  Default inputs are zero. Directed links forward a driven bit after
  the specified delay in clocks. Use `limit` to bound execution, by
  default 1,000,000 clocks. See the [simulation model](simulation.md).
- `expect` lists one decoded RX string per lane. Add `"fault": true`
  to a lane to expect a WAIT timeout and compare its completed prefix.
  For example, `{"rx":"","fault":true}` expects no committed bytes.
  An omitted expectation checks for completion without faults and leaves
  RX unchecked. Omitting scenarios runs one such case with zero inputs.
- Source equivalence is checked for arbitrary inputs with both existing
  translation validators. Protocol expectations are tested on the supplied
  scenarios only. The standard .ev assembler is used here. The specialized
  [I²C section linker](../protocols/i2c/build.js) still has its own build path.

The report contains per-lane [static analysis](analysis.md), including
successful and fault timing bounds, unreachable PCs, loops and outputs
held through HALT. Inspect any existing binary independently.

```sh
node ev.js inspect protocols/images/uart-rx-115200.bin --lane B
```

### Output and deployment

| File in the build directory | Contents |
|---|---|
| `index.html` | Offline viewer with scenario selection, waveform cursor, row zoom, current instructions, registers and fault navigation. |
| `report.json` | Project and source fingerprints, checks, timing and observed results. |
| `A.bin`, `A.hex`, `A.lst` | Little-endian device bytes, numeric hex words and disassembly. A second lane adds the B files. |
| `scenario-1.vcd`, etc. | Waveforms with timestamps in picoseconds. After 100,000 change events the HTML shows a partial trace and VCD is omitted. Scoring continues. |
| `device.json` | Verified image bytes, staged TX data, clock, RX conventions and CRC32 for the [Python loader](../host/README.md#deploy-a-project-with-one-device-file). |
| `manifest.json` | Inventory of generated files. Keep personal files outside this directory. |

A failed RX or timeout assertion publishes diagnostics and withholds
`device.json`, including on rebuild. A syntax error, invalid configuration,
simulation limit or failed proof stops before publishing, leaving the
last build untouched. Always check `verify` before loading. It reruns
the source checks on saved binaries and recomputes the packet, reports,
traces and inventory. Stale files, extra files or edits fail verification.
A viewer change in a new SDK revision also requires rebuilding.
These checks assume trusted source files and tools. The CRC detects
transfer errors and cannot authenticate a sender.

## Describe a cluster

```sh
node ev.js init out/tree --template quorum
node ev.js run out/tree
node ev.js verify out/tree
```

The report displays the verified read and drive intervals for any
height. The directory contains one .ev, .bin, .hex and .lst per height.
In cluster mode a topology replaces the device lanes and scenarios.

```json
{
  "format": "easyverify-project-v1",
  "clockHz": 60000000,
  "cluster": {
    "protocol": "quorum",
    "depth": 40,
    "rows": 64,
    "deadline": 52818,
    "timing": {"minDelay": 3, "maxDelay": 5, "skew": 1, "margin": 1}
  }
}
```

| Starter | Meaning |
|---|---|
| [quorum](../cluster/quorum) | Two ready replicas in every shard. Depth 1–40 and 64 rows. Runs 32 pairs of compressed vote trials in addition to the proof. |
| [grant](../cluster/route) | Return a grant to a requester using a shared priority phase. |
| [prefix](../cluster/route) | Return the exclusive XOR prefix to each participant. |
| [ready](../cluster) | Require a ready member of every group of four. Minimum depth 3. |

Binary trees use 1–64 rows and depths up to 32, subject to the compiler's
timing limits. Additional protocol names include `and`, `or`, `xor`,
`lut-...`, `prefix-or`, `prefix-and` and `prefix-xnor`.
Optional `deadline` bounds the batch in clocks. Timing values are integer
clocks. Quorum uses fixed firmware and checks the requested timing against
it. The other compilers schedule around the timing request. Consult the
linked protocol documents for the separate clock, delivery and topology
assumptions. The output represents a conditional proof over identical
copies at each height. Loading a physical cluster is outside this workflow.

## Use from Node

```js
const ev = require('./sdk')
const {project, files} = ev.starter('uart')
const result = ev.evaluate(project, name => files[name])
if (!result.report.ok) throw Error(result.report.errors.join('\\n'))
console.log(result.report.scenarios[0].lanes[1].decoded)
console.log(result.files['device.json'])
```

`initProject(dir, template)`, `runProject(dir)` and `verifyProject(dir)`
use the filesystem. The two latter calls return `{directory, report}`.
`evaluate(project, readSource, readBinary?)` returns `{report, files, traces}`
in memory. Supply a third callback returning Uint8Array data to verify
existing binaries by filename. Compare the returned files with the
supplied deployment artifacts, or use `verifyProject` for the complete
directory check. The [SDK entry point](index.js) also exports the
assembler, compilers, image codecs, validators and simulator.

## Test the stack

```sh
node sdk/test-project.js
node sdk/test-viewer.js
node sdk/test-analyze.js
node sdk/test-simulate.js
```

Use `--host` on the analyzer test for 30,434 cross-language validation
decisions. Use `--rtl` on the simulator test to compare every clock of
both UART scenarios with the public chip pins. The [host tests](../host)
also send the generated UART and SPI packets to the RTL through Python.
