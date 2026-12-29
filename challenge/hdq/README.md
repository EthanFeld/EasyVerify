# The chip heard itself

**One unchanged EasyVerify chip. One 18-word image. An unfamiliar
single-wire protocol.** A programmer working from a written brief got
the command pulses right and failed every case. The chip heard the end
of its own command as the beginning of the reply.

[Save the interactive trace](https://raw.githubusercontent.com/EthanFeld/EasyVerify/main/demo/hdq/index.html)
and open it offline. Compare ticks 1781 and 1783. Then choose the
post-trial control to find a failure that survives all 401 tests.

## The blind trial

I selected a single-byte [TI HDQ8 read](CONTRACT.md) after layout.
I found no prior HDQ program in the repository at [the baseline](https://github.com/EthanFeld/EasyVerify/tree/97978e6c5254d62bfcb9b7b48ce3cf591c5359c3).
The 1 MHz digital profile uses the timing ranges in TI's
[application report](https://www.ti.com/lit/an/slua408a/slua408a.pdf)
and read polarity from the [data sheet](https://www.ti.com/lit/ds/symlink/bq27000.pdf).
The host supplies a reversed command byte at RUN and reverses the RX
byte afterward. It never supplies the reply or its timing. The chip
generates the break, sends seven address bits and the read bit, turns
the same open-drain pin around and decodes eight variable-width pulses.

1. A separate agent wrote the [pin judge](judge.js) and [cases](vectors.json).
   Before assigning the program, I [published the brief and SHA-256
   commitments](https://github.com/EthanFeld/EasyVerify/commit/00227a5d1b598d5cbb0616db11bbe4cc22357234)
   to the tests, [scorer](score.js), compiler, chip and layout configuration.
2. A new AI agent received the protocol requirements and assembly
   semantics in text, with one public example. It had no inherited
   conversation, used no tools and had no access through the task to
   the judge or examples on disk. I transcribed its [first answer](read.ev)
   verbatim and scored it before requesting a repair. The original
   [source and score](https://github.com/EthanFeld/EasyVerify/commit/16517bfeba8db4f4f91b3c303a38972bd5755029)
   remain in history.
3. Its only feedback was that the public example finished at tick 1926
   instead of 3513, with its exact public stimulus. The same author
   supplied one [repair](repaired.ev) without tools. No hidden result,
   diagnosis, source change or timing hint went to the author.
4. I wrote the formal proof and the timing control after the trial.
   A third agent wrote the public-pin RTL fixture. These agents share
   a model family. This is an internal experiment with a blind author.
   It measures one task and provides no independent human replication.
   The commitments pin the files. They cannot certify how people or
   agents were isolated.

| Candidate | Public | Held out | Words | Extra test |
| --- | ---: | ---: | ---: | --- |
| [First submission](first.json) | 0/1 | 0/400 | 18 | Misreads its own low |
| [Author's repair](repaired.json) | 1/1 | 400/400 | 18 | Correct timeout |
| Later 74-tick control | 1/1 | 400/400 | 18 | Incorrect success |

The scores come from the frozen instruction simulator. The held-out
set includes every 7-bit address and every reply byte. At each bit
position it spans every permitted integer width and gap individually.
The formal argument supplies the coverage of joint combinations.
The successful-read domain contains about **1.44 × 10³²** digital
transactions. There are 128 addresses, 131 first gaps, seven further
gaps with 61 choices each and eight pulses with 85 legal widths each.
Each width already determines the data bit, so the count
`128 × 131 × 61⁷ × 85⁸` includes the reply byte exactly once.

## Two lines and a one-clock counterexample

On the public case the controller releases P0 at tick 1780. At the
next rising edge the first synchronizer stage sees the change, then
the second, then the executing instruction. At 1781 the original WAIT
still reads low. At 1926 its rise check sees the real first response
low and faults. The repaired read returns RX 0x69 at 3513.

| Setting | First listening tick | Inclusive final tick |
| --- | ---: | ---: |
| Release for 1, WAIT for 203 | 1781 | 1983 |
| Release for 40, WAIT for 164 | 1820 | 1983 |
| Release for 74, WAIT for 130 | 1854 | 1983 |

The latest safe listening start is 1853. Starting at 1854 consumes
an early low one tick late. Z3 found the unique first gap and width
that make this particular delayed high check accept an overlong first
pulse. The peer starts at the 190-tick minimum and holds low for 146
ticks. Both boundary values occur in the original suite, but their
combination escaped it. The remaining seven pulses form a concrete
replay. The good controller faults at 1998. The control is still
running then and returns 0x69 at 3503. Both behaviors reproduce on
the unmodified RTL. The extra case is outside the blind score.

## What was proved

* [Protocol](proof.js) uses the independent source reader. Z3 checks an
  arbitrary command tick over all 128 addresses. In the response phase
  the reader checks the program structure and rules out extra drives
  and unrelated pin dependencies. At every falling-edge WAIT it
  considers an arbitrary already-received prefix, previous low width,
  current gap and width. A valid pulse appends the correct bit and
  arrives at the next WAIT exactly 146 ticks after its synchronized
  fall, or finishes the last bit at +250. A missing fall preserves the
  prefix. An overlong zero faults with that zero appended. The model
  includes an arbitrarily late edge because every later edge and an
  absent one look identical up to the specified deadline.
* Each of 28 obligations has a satisfiable domain and an unsatisfiable
  violation query. Three negative controls have satisfiable violations.
  Two further solver scripts search for the missed fault and check the
  guard boundary. The exact safe guard range is **3 through 73** when
  the initial hold plus WAIT count stays at 204. All 71 choices
  establish the same induction cut. The common counterexample excludes
  every other positive split.
* [Translation validation](../../formal/translation) checks each source
  against the exact bytes used on the chip. Each 60-instruction source
  becomes 18 words. All three translations are faithful, including the
  two wrong programs. The port and 2,101-bit core checks link the
  repaired program to single-lane execution.
* [RTL replay](tb.sv) loads the repair once through CLEAR and PUSH.
  The peer starts its timer from the final observed command edge.
  The [pin monitor](bench.js) checks all 1,427,900 clocks, including
  setup and readout, across 337 successful reads and 64 requested
  timeouts. Each fault is followed by a successful RUN without reset
  or reload. The 74-tick control passes the same 401 RTL cases and
  fails on case 402. The first submission's public failure is replayed
  separately. See the [captured results](results.json).
* [Routed replay](routed.json) checks three transactions with the
  archived 99,827-cell netlist and pinned IHP models. The last legal
  first fall, first late fall and recovery give identical pin logs to
  RTL over 10,177 clocks. The [separate netlist proof](../../formal/chain/gates)
  covers the chip's transition relation.

The tests use integer clocks and ideal pull-up resolution. Analog
thresholds, noise, metastability, early invalid pulses, device register
semantics, writes and multi-byte coherence are outside the claim.

## Reproduce

From the repository root use Node 22, Yosys, Z3 and Icarus Verilog
with vvp. The runner compares both first and repaired scores to their
records and fails on a changed commitment.

```sh
node challenge/hdq/judge.js
node challenge/hdq/run.js
node demo/hdq/build.js --check
```

To include the routed subset use the pinned cell models and run

```sh
node formal/chain/gates/fetch.js
node challenge/hdq/run.js --routed
```

Each run creates a fresh folder under `out/hdq/`. Inspect the generated
SMT queries and answers in `proof/`, the listings, the translation logs
and each bench's change-compressed public pin trace. The inspector
uses reconstructed simulator traces and labels those separately.
