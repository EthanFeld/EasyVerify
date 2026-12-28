# From source text to the execution core

The proof unit is **one source program and one exact binary**. Given the loaded image, a clean launch and the same synchronized inputs, accepted translations preserve the pin values, output enables, RX, retirement and success or timeout timing of the source. This includes nonterminating branch paths. It allows different instruction boundaries and temporary differences in TX rotation.

Try a program with Node.js 22, Yosys, Z3, Icarus Verilog and vvp on PATH.

```sh
node ev.js prove examples/spi.ev
node ev.js compact examples/spi.ev out/spi
node ev.js prove examples/spi.ev out/spi.bin --json
```

The second proof reads the bytes supplied by the caller. It never rebuilds that candidate. Proof files go to a fresh directory under `out/translation`. The JSON result includes the image and source hashes. The command checks the universal core theorem as well as the individual translation and launch.

## What connects the two proofs?

1. [Independent input readers](reader.js) interpret the assembly, labels and bounded `.times` expansion, then decode the candidate as little-endian 32-bit words. The source reader accepts unsigned decimal, binary and hexadecimal operands. It does not call the production assembler or partitioner.
2. [The product graph](product.js) starts at both entries. It carries source and hardware PCs, ages, orientations, retained output when needed and the hardware repeat counter. Each STEP pair advances as far as the next instruction boundary on either side. The interval represents **every** tick in that overlap. A 511 + 3 tick source and a 512 + 2 tick image have three intersections. A sample delayed by one clock fails even if the final bus is unchanged.
3. For each intersection, [the runner](prove.js) asks Z3 to find an admissible state, then to find a different next state. A pass requires SAT followed by UNSAT. Identical queries share a solver result. The comparison covers all 53 live register bits against the source effects and the proposed machine control state. The candidate transition comes from Yosys lowering [the shared equations](core/execute.vh) through [isa.sv](core/isa.sv). A second, [universal RTL proof](core) compares those same equations with the actual core, including every bit of writable instruction RAM and the combinational fetch and retirement signals.
4. [The single-lane port proof](port) checks the wrapper's accepted commands, byte ordering, staging, capacity guards, RAM write signals and launch. It uses arbitrary sampled host data under the stated mode assumptions. A reversed staging order must fail.
5. [The loader bench](load.sv) sends the same byte buffers through CLEAR, PUSH and RUN on the unmodified wrapper. It observes every loaded word and the initial state at launch. A deliberately corrupted PUSH must be detected. The replay covers one normal single-lane launch per image. The [decoder suite](../../challenge/sigrok) separately exercises paired and burst execution through the wrapper in simulation.

## Why loops and WAITs are covered

The induction hypothesis relates equal pads and RX to a shared symbolic TX byte at the start of a region. Each side may have a different rotation offset. When a STEP continues across an intersection, the incoming latch is the preceding source drive. The previous query checked that the implementation produced it. Later ticks of an interval assume the hold invariant and must preserve it. Only the issuing tick may sample or rotate. The solver is free to choose any four synchronized pins on that tick.

At a control boundary both orientations must agree. A WAIT uses one symbolic age from zero through the inclusive deadline. Misses before expiry preserve the relation at the next age. The final miss faults and releases the pads. A hit, including a last-clock hit, falls through. Both outcomes of each branch enter the worklist. HALT checks completion or a chained restart with an arbitrary next TX. Revisited product states close an induction cycle. The graph overapproximates possible paths and can reject some equivalent rewrites. This is a safety and timing equivalence result, with no claim that arbitrary firmware eventually halts.

## Replay and falsification

```sh
node formal/translation/core/prove.js
node formal/translation/port/prove.js
node formal/translation/prove.js
node formal/translation/test.js
node formal/translation/prove.js --batch path/to/ev-and-bin-pairs
```

The default corpus covers 39 checked-in sources, four generated USB images and the two looping Ethernet programs. The long I²C sources use their existing relocating linker. The Ethernet images use the same direct assembly as their application. The product proof checks 3,419 graph intervals with 2,913 distinct pairs of queries across 45 images, including a 194-instruction USB host compacted to 64 words.

The corpus requires rejection of 12 altered binaries. Eight yield solver witnesses and four fail graph alignment. The [additional tests](test.js) exercise different legal hold boundaries, a repeat containing a 65,536-clock WAIT, a live cycle, three graph rejections and eight more solver counterexamples. The core checks eight RTL mutations separately.

Replay `proof.smt2` with `z3 -smt2`. A discrepancy produces `counterexample.smt2` and a concrete model in `counterexample.txt`. The mutation suite saves one example per solver-detected fault. In a model, k is the zero-based clock within the intersection, P is the pin sample, Q the region TX, R the old RX, L the entry pads, B the next byte and C the chain choice. The packed register order is busy, done, fault, PC, elapsed, remaining, shift, RX, value and OE. A model shows a violation of the local invariant. Its entry state may be more general than an observable execution from reset.

The trusted parts include the independent source semantics, graph generator, equation extraction, solvers and the ordinary digital clock model. This is per-output translation validation. There is no theorem over every execution of the JavaScript compiler. Burst RAM contents, external peers, asynchronous input physics, waveform intent and protocol compliance need their own checks. The concrete loader replay does not quantify over possible host schedules.
