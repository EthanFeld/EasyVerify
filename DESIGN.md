# Programming model

The instruction contract below describes one engine. The top can start two
engines simultaneously. A uses P0 and P1, B uses P2 and P3, and both use
local pin numbers 0 and 1. The loader enforces this separation. A single
engine can use all four pins. See [host commands and status](rtl/README.md).
Because each lane observes only its own input pins, time and initial byte,
compacting either lane while preserving its tick trace also preserves their
combined output and status. External feedback through the board still needs
its own timing analysis.

## Hardware contract

Every instruction is one 32-bit word. The engine has four protocol pins, 64 words of writable storage, one rotating eight-bit transmit register and an eight-bit receive register. The sequencer loads a program while idle. RUN resets the output latches, program counter and RX, loads TX, and begins execution on the following rising edge. Cycle zero is that first execution edge. A pin sample refers to the synchronized signal visible before the edge. A drive is measured just after the edge.

| Bits | STEP (opcode 00) |
|---|---|
| 29..26 | Output value, P3 through P0 |
| 25..22 | Output enable mask, one means drive |
| 21..20 | Source mode for P0 |
| 19 | Rotate TX once on issue |
| 18..16 | 0 for no sample, 1 through 4 for P0 through P3 |
| 15..13 | Distance back to first repeated instruction, in words |
| 12..9 | Additional trips, 0 through 15 |
| 8..0 | Duration minus one, for 1 through 512 clocks |

| Bits 31..30 | Instruction | Other fields |
|---|---|---|
| 00 | STEP | See above |
| 01 | WAIT | Pin in 29..28, level in 27, timeout minus one in 15..0 |
| 10 | BRANCH | Pin in 29..28, level in 27, absolute destination in 5..0 |
| 11 | HALT | All other bits zero |

Unused fields must be zero. The assembler accepts decimal or hexadecimal integers. Each line contains one instruction, a label ending in a colon, or a directive. A semicolon in assembly starts a comment.

```text
step duration value enable [mode] [rotate] [sample]
wait pin level timeout
branch pin level label
halt
```

- STEP reads the old TX value. Modes `lit`, `lsb`, `msb`, `od` have codes 0 through 3. In literal mode the four output bits come from value. LSB and MSB replace value bit 0 with the selected TX bit. Open drain forces value bit 0 low and enables its driver only for a zero TX MSB. The other pins remain programmable.
- Rotation is optional, specified as 0 or 1. Literal and LSB rotate right. MSB and OD rotate left. A sample of `p0` through `p3` shifts RX left and appends one bit. A dash skips sampling. Drive, sample and rotation each happen once, including in a multi-clock STEP.
- WAIT holds all drives. It checks immediately and then on each clock, including its deadline. A match advances on that tick. Failure on the last tick stops with fault and releases all pins. The I²C probe can recover from a stuck-low SCL as long as the core clock is running.
- BRANCH holds the current drives for one tick. Matching the selected level transfers to the label, otherwise execution continues. HALT consumes one tick, leaves the drives unchanged and asserts done. An ordinary branch can produce an infinite loop. The simulator has a cycle bound and the host can abort.
- `.times N` and `.end` expand N copies, from 1 through 64. No nesting or labels inside this directive. The optimizer chooses the actual repeat fields. A zero-overhead repeat covers 1 through 8 words, ends with a STEP, and runs up to 16 trips. It may include waits. Repeats cannot overlap or contain a branch or branch target in their interior.

The host assembler accepts at most 512 expanded instructions, or 64 with branches. The emitted image must fit 64. Only the host tools validate the code structure. Load trusted programs.

## Repeating a transaction with new data

Each lane has two additional 64 × 8 arrays. One holds host-supplied TX
bytes. The other records successful RX bytes. Across the two lanes this
adds 2,048 payload bits alongside the existing 4,096 program bits. The
host fills the arrays once through the [burst commands](rtl/README.md#autonomous-bursts).
Programs retain all 64 instruction slots. Their binary format is unchanged.

Each lane tracks a separate completion count. The current TX register
feeds the running program while the next byte is available at the store's
read port. On HALT, the wrapper captures the old RX and its slot, then
writes the array on the next clock. A nonfinal HALT starts a new invocation
with fresh TX, zero RX and zero loop state. It leaves the pad latches
alone. For a waveform that spans several invocations the firmware must
budget one clock for HALT. The [RGBW program](protocols/burst/rgbw.ev)
shortens its last low interval by precisely that clock.

At the first WAIT timeout the lane stops without committing its partial
result. The other engine's count and pin timing remain independent. The
read path waits for pending writes and masks entries outside the committed
prefix. Validity comes from counts, so the arrays need no power-up contents.
The interface accepts a bounded batch, with no host refill during execution.

## Why the search can find a shorter loop

The `rz` example drives one data bit and then a fixed zero. Rotation may occur when the bit is issued or when zero is issued. Alternating these choices gives a four-word repeating pattern after ordinary loop packing. Moving every rotation to the zero phase produces a two-word pattern. Both programs consume 64 drive clocks and one HALT.

The optimizer splits at branch targets, fallthroughs and stops. It projects every source STEP onto constant outputs or expressions over the eight original TX bits. Each dynamic programming state records a source position and which original TX bit currently occupies the least significant position.

1. Generate legal STEP encodings, including alternate rotations. Merge constant runs only across boundaries without another sample and within 512 clocks. At a wait, preserve TX orientation as well as the comparison and deadline.
2. Search candidate loop bodies up to eight words. Compare each later trip to the first by translating its symbolic bit indices by the net rotation. The same repeated instructions can therefore transmit different data on each trip.
3. Retain the lowest storage cost at each state. Fewer issued instructions break ties within the dynamic program. Relocate branches and validate both the conventional and searched images. If the simple pass finds a smaller legal packing, use it.

Search keeps the original basic blocks, considers existing time boundaries and tests evenly partitioned groups of source events for repeated bodies. It cannot introduce new branches, split arbitrary intervals, nest loops or reorder samples. The result is a bounded search, with no global optimality claim for unrestricted programs.

## What equivalence covers

`lib/check.js` starts each block with eight distinct TX symbols. Its decoder explicitly expands packed repeats, rotates an array of symbols and builds a sequence of constant drive intervals. A receive event starts a new interval even if the value is unchanged. Wait records store the pin, level, deadline and current TX ordering. A block ends with its TX permutation and a control-flow destination expressed as a block number.

Equal records imply identical pin values and enables at each tick, identical receive samples for any synchronized input sequence, the same waiting and timeout behavior, and equal state at corresponding block exits. Starting with the same initial state, the argument repeats for any number of visited blocks. The checker compares all syntactic blocks, even unreachable ones, so some behaviorally equivalent rewrites will be rejected. It permits different intermediate TX order and program counters. A timeout must leave the same TX order.

This is translation validation inside the specified digital semantics. Both tools use the same basic-block parser. Errors in a shared specification remain possible. The separately written protocol tests, RTL comparisons and formal checks address different failure modes.

## Programming a cluster

The [distributed compiler](cluster) uses three of the four pins of an
unpaired lane. A parent reads its children on P1 and P2. It sends a result
on P0, releases that wire, then reads the return value there. It sends
that value to both children. Branches choose data while all paths preserve
the same drive and read times. A chained HALT starts the next vote.

This discipline lets the [binary checker](cluster/proof.js) establish a
local truth table and fixed timing intervals for each height. Adjacent
levels must meet both the sampling and pad-release bounds, including
the transition to the next row. The composition argument assumes a
common clock with bounded start offsets, correct wiring and identical
images at each height. No inter-chip timing guarantee follows from
single-engine translation validation alone.

In the [multi-clock experiment](cluster/fabric), the fixed-time contract
ends at a group boundary. Every controller loads the same checked images,
monitors the drive and read schedule, and waits for all leaf RX bytes to
agree before sending a vector. A sequence-checked handshake crosses clock
domains. An atomic AND tree delivers the decision to one consumer. This
trades global broadcast for independent local clocks. The additional
controllers and internal routes are separate from the tapeout RTL.

### Different answers on the return path

The [routing compiler](cluster/route) lets an interior program remember
its inputs through the branch path it takes. On the return pass it can
send different values to its two children. An exclusive scan uses this
to propagate the fold of all earlier leaves. An arbiter passes permission
to only one requesting child, using P3 to break ties. The binary checker
verifies the timing window for that external priority input across all
heights, including accumulated startup skew.

At a sensor leaf, the [transmitter](cluster/route/bus) on lane B can
branch on the same signal that lane A records. Its 22-word variant
makes the decision by majority across three sample times before starting
a frame. This adds no state to the silicon. The shortest return pulse
must cover all three sampling times under the deployed timing budget.

## Timing synthesis

The timing tuner is separate from exact equivalence. It enumerates low and high phases of 1 to `maxPhase` clocks, sampling once at an integer offset in the high phase. For a low phase L, high phase H and offset D it requires the following.

- L and H must meet their respective minima.
- L + D must be at least `latestValid + guard`.
- H − D must be at least `guard`.

All times are at the core boundary. The example models a peripheral whose data stays valid until the next bit cell starts, with no additional duty-cycle, CS, or frequency limits beyond those encoded. It is illustrative. To model a real device, add every applicable limit to the monitor and enforce the actual device clock maximum.

The monitor observes the candidate on a test TX byte with high input data. RX transitions expose its first eight sample instants. It measures clock edges and checks the frame envelope. This monitor is specific to the generated single-byte template. The separate regression varies the data, phase and input arrival lag. The reported frontier keeps schedules for which no selected candidate can improve either size or period without worsening the other.
