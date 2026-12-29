# EasyVerify — new protocols on a frozen chip

**Ethan Feldman · EasyVerify · Jane Street Protocol Emulator ASIC Competition**

EasyVerify fits two programmable protocol engines in one 8×4 Tiny Tapeout slot.
Load new firmware through its pins to [read an I²C register](../protocols/i2c)
while receiving UART, or give one engine all four pins and turn it into
an [SPI target](../protocols/target). After routing, we chose twelve more
[operations](../challenge) by a published draw. All twelve passed their
pin tests with the hardware and compiler frozen.

**[Start with the exchange](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/exchange/index.html).**
Save the HTML and open it offline. In auction 34, click **Value #33**.
One engine reads a position, a market observation and a signal from
another chip. Its 61-word program posts a bid and waits for a grant on
the same wire. Open the instructions to see how it decides. Reload that
chip with a 53-word router or a 30-word exchange and it speaks the other
side of the protocol. All three roles use the same four-pin interface.

Now select **Next change**. A one-tick edit changed the trading pair but
left the execution price alone. The altered positions and signals affect
12 later trades. The [experiment](../cluster/market/scale) connects
192 copies of the frozen RTL to see how decisions on individual chips
compose.

**[Give one chip a new protocol](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/hdq/index.html).**
The [blind HDQ trial](../challenge/hdq) uses one program for all 128
address fields. A separate AI agent wrote it from the protocol and
instruction descriptions after I published commitments to the hidden
tests and toolchain. Its first attempt failed every test. On the public
example, the chip read its own last command pulse as a reply. With only
the observed public finish time as feedback, the author changed two
constants. The corrected 18-word program passed 400 held-out cases,
including all 64 timeout and recovery pairs.

Try the **74-tick** control. It passes those tests too. Z3 found a
combination that exposes its bug. The earliest reply begins with a zero
one tick too long. The repair faults at tick 1998, while the control
returns a plausible byte at 3503. Both results reproduce at the RTL
pins. This separates faithful translation from correct protocol behavior.

**[Download the SPI walkthrough](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/chain/index.html).**
Open the HTML offline and choose **Damaged firmware**. One missing
sample changes a gate-level read from `0x96` to `0x16`. Then try **Wrong pin**.
That program compiles faithfully but violates SPI. The [reproduction
guide](../formal/chain) connects the protocol proof and 18-word firmware
to the RTL and routed gates. Choose an interrupted bit to see the chip
preserve its received prefix and recover without a reload. The frozen
netlist matches the RTL on all 15,133 clocks. The [routed gate proof](../formal/chain/gates)
goes further. It checks both engines, every memory, all 6,269 next-state bits
and 24 outputs for arbitrary digital inputs from corresponding states.
It checks every flip-flop clock and asynchronous reset as well.

**[Which I²C read fails?](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/formal/i2c/index.html)**
Open the saved HTML and compare reads 66 through 68. The target holds the
clock low one tick longer and the read times out. The wire has risen, but
the synchronized input reaches the program too late. The [controller proof](../formal/i2c)
covers 112 addresses, every reply byte and independent stretching on 19
clock releases. The same 38 words handle all 68 runs.

The [offline protocol explorer](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/sigrok/index.html) shows what the chip
actually drives. Choose **usb_request** to follow a USB SET_ADDRESS
exchange through six packets. Two lanes use the same three-word
serializer with different data. The [full trial](../challenge/sigrok)
matched 101 upstream sigrok decoder IDs across 45 underlying logic
decoders. Each example fits one chip. These are digital transaction
captures. Separate trials exercise responses to live inputs.

The [compiler proof](../formal/translation) starts from the source text
and the emitted bytes. It covers all TX values and synchronized pin
histories for each validated program. We checked 45 existing firmware
images and the 101 decoder examples. The RTL proof checks every bit
of one engine's state, including its writable program memory. The
single-lane loader proof checks how those bytes reach the engine.

We then gave [30 more wire tasks](../challenge/blind) to an AI agent
and asked it to work from the contracts without reading the tests.
A single Tang Nano 20K image ran all 30 by accepting new firmware
through UART. [Compare its captured pins with a damaged program](../demo/blind).

[Watch the three-minute demonstration](../demo/showcase). At 1:46 a
program decides when to insert an extra bit in a USB packet. At 2:30
the player replays 256 requests sent over a physical UART.

## Try a fault on one lane

From the repository root with Node.js 22, run the [project tools](../sdk).
This example runs locally without a board or any package installation.

```sh
node ev.js init out/uart --template uart
node ev.js run out/uart
node ev.js verify out/uart
```

Open `out/uart/out/easyverify/index.html`. Select **Disconnected receiver**
and **Jump to timeout**. At clock 65,536 the receiver gives up waiting
for a start bit. The transmitter finishes all twelve bytes. The simulator
and the [chip RTL](../sdk/simulation.md) agreed on every output and enable
over 137,568 clocks across the connected and disconnected tests.

## Can we trust a smaller protocol program?

Our program for one low-speed USB host exchange starts at 194 instructions.
One engine stores 64. Dropping one wait can make a program fit and still
leave it wrong for the next device. The compiler searches for a smaller
implementation and checks its pin timing against the source before loading.

The [host fits in exactly 64 words](../protocols/usb). The corresponding
device fits in 59. Two copies of the same design exchange an IN token, a
DATA0 packet containing FF and an ACK. The data forces two stuffed bits.
A second pair demonstrates a device returning NAK. Both directions run
with separate clocks. Errors have a visible consequence. An incorrect
request silences the device, and a corrupted reply suppresses ACK.

## What changes on the chip

There are four operations. STEP holds a drive pattern for a programmed
duration and can sample a pin or rotate data. WAIT compares a pin on each
clock until a deadline. BRANCH selects a path from a live input. HALT
finishes a transaction or advances to the next data row. None knows about
packets, bit stuffing or serial ports.

The two engines can own two pins apiece. One can instead use all four.
Each has 64 writable instructions, 64 TX bytes and 64 RX bytes. A common
clock and launch edge make the relative timing observable. Local counters
let one program keep moving while another waits or faults. The 2,048
bits of payload memory allow the host to leave the interface alone during
a burst. [Pin interface](../rtl/README.md) · [Instruction set](../DESIGN.md)

### Can it react to information the host has never seen?

[The UART bridge](../protocols/bridge) begins forwarding an 8N1 frame
33 clocks after its incoming start bit. The first data bit has yet to
arrive. A branch on each received bit chooses what to drive. Both paths
take the same time, so a long run of zeroes and a rapidly alternating
byte incur the same 550 ns delay. An instruction can select a different
mask bit as the transmit register rotates.

One launch can transform two simultaneous streams, 64 bytes each. The
interpreter checks all 256 inputs against all 256 mask values for each
of four images. The two-lane RTL test exercises 1,024 good frames plus
framing and timeout failures. This is a cut-through bridge. A late error
cannot recall a bit that has left the pin. There is no general ALU or
refill while running.

## Why compaction needs its own checker

Imagine two instructions driving the same low level. Moving a rotation
between them could expose a repeating loop. Merging the intervals can
also silently discard a receive sample. A viewer showing only output
voltage would miss the second error.

The compiler labels the eight original TX bits individually. Within
each basic block it considers different sites for rotations, equivalent
constant intervals and loops of up to eight instructions. A loop may
shift the data on each trip. Consequently its second trip can emit a
different byte pattern. The optimizer searches over both source position
and register orientation.

A separate validator expands each candidate's loops and records
drive values, direction, sample times, wait conditions and deadlines,
outgoing register order and branch destinations. It compares these
records with the original one block at a time. Matching records preserve
the visible digital behavior for any synchronized inputs under the
[instruction model](../DESIGN.md#what-equivalence-covers). This checks
each translation. It cannot tell whether the original specification
itself is correct. This quick check shares the compiler's block parser.
For a separate check, [`node ev.js prove`](../formal/translation) reads
the source and emitted bytes independently of that parser.

| Experiment | Observation | Why it matters |
|---|---|---|
| [Reed](../demo/proof) | 151 expanded words, 97 with the earlier search, 9 with compaction | The same trace becomes loadable |
| [Vela](verification.md) | Changing one bit passes four examples. A hidden input separates the traces at clock 29 | Waiting for the wrong pin can appear correct |
| [1-Wire](../challenge#a-missed-error-worth-keeping) | Shortening a loop changes no measured pin on a 500 µs reset | The symbolic check still rejects it. A shorter reset exposes a spurious presence pulse |
| [Held-out compiler cases](../trial/REPORT.md) | 244 of 244 fit the store, up from 184. Three miss tighter targets | These are generated compiler tasks, distinct from the wire trials |

## Freeze the gates, then choose the next jobs

We published a [pool and pass conditions](../challenge/PLAN.md) after
routing the chip. GitHub then assigned a workflow run number that selected
12 of the 16 tasks. Source checks cover the hardware, configuration and
compiler components. Every selected task has a result.

All twelve passed at the wrapper pins over **216,135 execution clocks**
for the nominal runs. Five expanded programs were too large to load.
The largest packed image uses 36 words. The peer fixtures also detected
twelve intentionally damaged loads, one per task. The scope includes
single transactions, a line code and device emulations. The pool was
chosen by the project and the pass rate applies only to those tests.
[Draw, source, limits and reproduction](../challenge)

### Can a second author do it?

For the next round one agent wrote the timing contracts and a separate
pin judge. A second wrote firmware against those contracts. Three input
cases per task were held back from the author. Both agents used the same
workspace. The separation was procedural. The tasks cover named
operations, including some fragments that share a transport.

The first hand-in passed 120 of 120 cases. Twenty expanded images
exceeded the store. The largest resulting program was 30 words.
We uploaded each program, input byte and peer schedule to an FPGA.
The board sent back only observations. Its [3,806 timestamped pin
records](../fpga/tang20k/blind) cover the normal runs, 30 mutations
and four timeouts. Both the contract judge and a byte comparison
against RTL agreed. The FPGA clock stayed at 60 MHz, so the experiment
checks relative timing in clocks. The simulated peers live on the board.

### How far do the stretch protocols go?

The original 10 Mbit/s test generates 256 Manchester bits of a frame prefix from
host-encoded half bits. The two fixed USB exchanges recognize particular packets
and compute CRCs and stuffing when building firmware. They do not implement
enumeration or a general packet receiver. The two USB pairs passed at
five clock ratios. Another 408 trials injected corrupted symbols or valid
tokens for the wrong request.

**How dependent is that demonstration on the address?** The
[compile survey](../protocols/usb/survey) changes the address and endpoint
over 1,905 combinations. For NAK, both images fit in 1,655 cases. With
DATA0 FF and ACK, both fit in only 110. Each transaction needs its own
pair of images. The payload, stuffing and token pattern all affect the
space cost. This is a capacity test, separate from the two wire tests.

## Change a packet without changing firmware

The [digital 10BASE-T link](../protocols/ethernet) changes addresses and
payloads without reloading either chip. A transmitter uses 18 words to
generate Manchester cells. A receiver uses 28 words to find the next
transition and emit a recovered bit. Only the sampled line polarity and
carrier enter its program. A separate MAC supplies framing, padding, FCS
and two receive slots.

With a simulated peer running at a 1% longer bit period, the last
midpoint of a 12,208-bit frame arrived 733 receiver clocks later than
fixed timing would predict. The receiver delivered all 1,514 body bytes.
[Induction](../protocols/ethernet/formal) checks arbitrary Manchester
streams under explicit sampled timing bounds. This is a full-duplex
digital experiment with external logic and two unchanged wrappers.

The [streaming USB experiment](../protocols/usb/live) moves the line
coding into the running program. A 12-word feeder supplies raw bits.
The 62-word transmitter tracks the line polarity and consecutive ones.
After six ones it pauses the feeder and inserts a transition. A 58-word
listener removes that extra bit and faults if the transition is missing.
Changing the payload now means writing data through the ordinary loader.

The RTL passed **2,410 transmissions** across three feeder rates and
rejected nine injected errors. The tests include all 2,048 encodings
of the IN address and endpoint fields and every one-byte DATA0 payload.
Temporal induction checks the transmitter against an independent model
for arbitrary synchronized input bits. The host supplies PID and CRC.
The transmitter and listener share a clock in this digital experiment.
USB electrical compliance and enumeration remain outside its scope.

The [paired CRC experiment](../protocols/autonomous) moves checksum arithmetic
into EasyVerify firmware. Two fixed programs of 49 and 9 words compute and
check USB token CRC5 and DATA CRC16 on one wrapper. The host supplies bit
rows and fixed coefficients, then copies the measured result into the
codec. The firmware detected 128 one-bit errors across five codewords.
For IN 112.4, changing one coefficient changed the returned CRC from
`0x0E` to `0x0F`. The fixed USB peer answered the original packet with
NAK, stayed silent for the damaged one, then answered NAK on recovery.
The experiment needs a P2-to-P1 connection and pad feedback. The current
row budget limits DATA to three bytes. Checksum generation and serialization
are separate passes.

### From raw fields to a CRC verdict in one run

The [streaming experiment](../protocols/stream) removes the copy between
passes. Load IN address and endpoint bits or zero to eight DATA0 bytes.
As each field bit goes out, firmware updates a distributed shift register.
The serializer asks for another bit only when ready, so a stuff cell pauses
the whole calculation. The final requests draw the CRC directly from that
register. A separate bank checks the received bits, including the CRC,
without reading the transmitter's state.

[Save the interactive capture](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/protocols/stream/index.html)
and open it locally. On IN 112.4 a one-clock feedback fault changes the CRC
from `0x0E` to `0x11` with the address and endpoint intact. The checker
rejects it and the fixed peer stays silent. A clean retry restores both the
CRC acceptance pulse and the NAK, with the same loaded programs.

The cost is replication. Sending uses four active chips for IN and eight
for DATA0. Receiving and checking use five and nine respectively.
The digital bench holds both widths and an optional fixed peer on a common
clock. Its CRC checker reports after the packet and does not generate a
time-critical USB reply.

### FPGA demonstration

In a [separate FPGA experiment](../fpga/tang20k/usb) the same two codec
programs talk to a scripted host. FPGA logic supplies the endpoint,
including CRCs, descriptors and address handling. The host first withholds
its ACK for SET_ADDRESS. The device repeats its response at the old address,
then changes to address 37 after the second attempt. The host reads the
product string, selects configuration 1 and exercises four vendor reads.
All 54 replies and 59 silent intervals matched RTL. This demonstrates
the digital sequence inside one FPGA. A physical USB host remains untested.

The [external pin model](../fpga/tang20k/usb/external) exposed a timing
problem. With the host bit period 0.4% shorter, the receiver lost a
SETUP data packet. Moving the first sample three clocks earlier changed
one firmware word. The same exchange then passed at five host periods.
The regression retains the missing ACK from the original program.

## How a protocol scales across copies of the ASIC

The [64-bot exchange](../cluster/market/scale) uses eight strategies,
two trees of 63 routers, one direction register and one exchange. One
launch runs 64 auctions. In each 384-clock auction the price appears at
clock 256 and the new positions at 364. A third input deliberately
leaves the book uncrossed in 14 auctions. The host preloads observation
and priority bits and reconstructs absolute prices and cash afterward.

The [formal checks](../cluster/market/scale/formal) cover legal books
with 8 to 65,536 traders in powers of two. A continuously eligible
order fills within one rotation when priority advances by one each
round. This requires state continuity across bursts for larger books.
The separate 65,536-bot software run evaluates 196,608 logical nodes
for 64 auctions using checked program tables. It samples distant desks
and does not complete a full rotation. The physical submission is one
8x4 chip.

### Can an exchange publish the right price and still lose a trade?

[Open the saved trading demo](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/market/index.html).
On the first auction Pivot buys a share from Value at 101. Flip one
instruction bit in the exchange. Pivot still buys at 101, but Value
keeps the share. The solver finds the extra share and the public RTL
pins reproduce it. Checking only the traded price would miss the error.

The [market](../cluster/market) uses eight stateful bots, fourteen
routers, a direction register and one exchange. Every role runs on
copies of the same chip. The protocol carries ranked orders up the trees
and private fills back down the same wires. With one launch the chips
run 64 rounds of 240 clocks, with no host activity between rounds.
Each bot can own one share. Cash and profit are reconstructed from the
public receipts. The synthetic market has one asset and two price
levels per side.

The [proofs](../cluster/market/formal) check which orders win, when
they must win, and whether every trade preserves shares and cash.
The outcome checker also finds the worst legal input for each bot.
Maker earns one tick versus the reference on every fill. In its worst
session 26 such fills fail to offset 95 ticks of losses on inventory.
The public-pin simulation reproduces the resulting 69-tick loss.

### When exactly one node should transmit

Four sensors have a byte ready for the same UART. Each reports its
request through a [tree of programmable chips](../cluster/route).
The top node permits one requesting subtree. Each relay repeats that
choice. At the winning leaf, the second engine can start its UART frame
on the clock after it samples permission. No CPU reads the decision
or selects a payload. A [burst test](../cluster/route/bus) ran 64 slots
with one launch, including a weighted allocation of 32, 16, 8 and 8.

**What if two transmitters think they won?** In RTL, a one-clock error
made sensors 0 and 3 drive together. Six more words of firmware let
each transmitter use a majority of three observations in the same time.
In the [hardware replay](../demo/grants), choose FF. The raw permission
mask is 7. Only sensor 3 drove and the receiver got 3B. The Tang Nano
passed [all 256 cases](../fpga/tang20k/grant). The shared line and
fault injection are inside the FPGA. The external UART carries commands
and measurements. Two bad samples can still defeat the majority.

For equal rotation, the [64-client proof](../cluster/route/formal)
shows a persistent requester wins within 64 accepted slots. Freezing
the priority can preserve exclusivity while starving another sender.
The deadline counts slots and assumes a working priority source.
[Advance one slot](../demo/fairness) to see the tight case and the
counterexample side by side.

### When every node needs the same answer

In the [distributed readiness program](../cluster), four replicas form
a group. One must be ready in every group. Ordinary firmware passes the
votes up a binary tree and the decision back down. Each level uses one
image. Its proof covers arbitrary child votes and a fresh return bit,
so two copies of a subtree can share a proof while receiving different data.

On a template for 4,096 leaves, that reuse reduces 49,140 local cases
to 96. The physical assumptions are explicit. If one link takes an extra
clock, a three-core SAT check shows how both leaves can get the wrong
answer. Retiming the same operation from 17 to 19 clocks restores the
guarantee for that delay. The largest [single-tree readiness test](../cluster/rtl.js)
uses 15 chips. A separate [arbitration and scan test](../cluster/route/rtl.md)
uses 31. The million-client figures describe a conditional proof.

The [largest connected RTL simulation](../cluster/fabric/large.md) runs 16 independently
clocked groups of seven chips. Each group checks its launch and wire timing.
All 768 group answers and 48 final decisions matched a separate reference.
The consumer combines only matching batches. In the two-group experiment,
a seven-clock link caused the hardware to withhold the batch. Changing
the row period from 33 to 41 clocks restored all 256 readiness decisions.
The submitted chip runs the wire protocol in firmware. The launch
controllers, monitors, mailboxes and final AND sit outside the ASIC.
The monitors use internal output-enable signals that cannot be read
directly from bonded pins. The UART, SPI and I²C examples run independently
of this infrastructure.

The [end-to-end proof](../cluster/fabric/endtoend) covers a smaller
configuration with two three-chip groups, one row, two-bit tags and no
arrival deadline. For arbitrary digital clock interleavings, every
offered decision combines the oldest accepted votes from both groups,
even after stalls and tag wrap. Once both mailboxes accept a result, it
becomes visible within three subsequent consumer clock edges. A stopped
clock can still prevent progress.

### Can one missing vote stop a trillion shards?

The [quorum program](../cluster/quorum) grants two ready replicas in each
shard permission to proceed only when every shard qualifies. At 2⁴⁰ shards,
the checker covers all possible votes with 42 firmware images, 336 local
input cases and 83 link contracts. The result assumes identical firmware
per height, a shared clock and reliable links with bounded delay.

In a separate software run, 83,886,079 nodes held individual state.
All 3,221,225,472 replica results matched the reference policy. Connected
RTL tests covered up to 19 chips for this protocol. [Try the offline
experiment](../demo/quorum/index.html) to see why a one-bit error can
leave the timing intact and split the decision in half.

## A request on a real wire

On a [Tang Nano 20K](../fpga/tang20k/cluster), a six-word program listens
to the board's external UART and a four-word program sends the reply.
Fourteen other copies run two voting trees. All 16 share one 27 MHz
clock. A board controller supplies eight rotations of each input byte,
so a single request tests eight ways to split the votes between groups.

All **256 input bytes** returned the expected results, covering 2,048
decisions with repetition. Each batch took 366 cycles (13.56 µs) excluding
startup and serial transport. A second consecutive FF deliberately held
one group back. The board reported a timeout at 399 cycles. The next
request, 03, returned 22 at sequence zero, confirming recovery.

## Evidence at each boundary

| Question | Evidence |
|---|---|
| Can one broken peer disrupt the other lane? | [A bad UART stop leaves 512 LED bits on schedule](../protocols/burst). The first 13 good receive bytes survive. |
| Do the digital rules match the implementation? | [Formal transition checks](../formal), independent pin monitors and [RTL regressions](verification.md) |
| Is the physical design feasible? | [GDS, precheck and gate test](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056) on the frozen revision. 65.787% utilization, worst setup +4.156 ns and hold +0.085 ns. One fanout warning remains. |
| Do gates behave like RTL? | [Functional comparisons](https://github.com/EthanFeld/EasyVerify/tree/layout-audit) plus [33,399 matching clocks across three corners](../timing). The delay adapter folds conditional paths and omits 24 top-level wire segments. Static timing analysis covers setup and hold. |
| Did the fault checks work on a board? | [Tang Nano 20K capture](../fpga/tang20k) at 60 MHz. The sequencer advanced by 62,116 checks between the first and last samples. All 32 polls matched the clean exchange, rejected request and withheld ACK. Both peers share an internal digital bus. |

## Reproduce the main results

Use Node.js 22, Icarus Verilog and VVP on PATH. No npm install is needed.

```sh
node demo/proof/build.js --check
node challenge/blind/run.js
node fpga/tang20k/blind/check.js
node fpga/tang20k/usb/check.js
node demo/fairness/check.js
node test/release.js
node protocols/target/test.js
node protocols/i2c/test.js --rtl
node challenge/run.js --emit
node protocols/usb/test.js
node protocols/usb/live/test.js --all-rtl
node protocols/ethernet/test.js --check
node protocols/bridge/test.js
node fpga/tang20k/check.js
node fpga/tang20k/sim.js
node fpga/tang20k/cluster/check.js
node fpga/tang20k/cluster/sim.js --reference
node fpga/tang20k/grant/check.js
node cluster/route/bus/noise.js
node demo/grants/build.js --check
node cluster/fabric/large.js
node demo/showcase/check.js
```

With Yosys and yosys-abc also on PATH, run the formal checks.

```sh
node protocols/usb/live/prove.js
node protocols/ethernet/formal/prove.js
node protocols/ethernet/formal/crc.js
node cluster/fabric/endtoend/prove.js
node cluster/route/formal/prove.js
node cluster/route/prove-calendar.js
node cluster/route/bus/prove.js
```

[Verification, AI assistance and limitations](verification.md) ·
[Sign-off and reproducibility checklist](competition.md) ·
[Data sheet](info.md) · [Apache 2.0](../LICENSE)
