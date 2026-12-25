# EasyVerify paired firmware trials

**The strongest result was automatic compaction.** It finished ahead on every one of 12 paired tasks. The median saving was 2.058 seconds. With feedback alone the median saving was 0.528 seconds, and the trial never observed a participant needing to act on a symbolic error. A separate fault-injection experiment shows what that feedback can catch.

Four independent coding agents worked on two sets of 12 synthetic firmware problems. Every agent optimized a supplied reference on the same 64-word EasyVerify engine. All 48 agent-task combinations succeeded within budget. First correct programs had the same size within each pair. These measurements concern agent-assisted firmware compaction. They do not measure developer speed across processor architectures, writing firmware from a datasheet, silicon speed or human productivity.

## Results

| Intervention | Baseline median | Enabled median | Median paired saving | Faster pairs | First try successes, baseline / enabled |
|---|---:|---:|---:|---:|---:|
| Immediate symbolic feedback | 6.859 s | 6.181 s | 0.528 s | 11 / 12 | 10 / 12 vs 12 / 12 |
| Automatic compaction | 8.223 s | 5.887 s | 2.058 s | 12 / 12 | 10 / 12 vs 12 / 12 |

The paired saving is the median of each task's baseline time minus its enabled time. Subtracting the two group medians gives a different statistic. Each time includes reading the revealed problem, reasoning, typing, scheduling and command startup. Several agents and test jobs shared the machine.

**Feedback.** A and B had the same assembler, peephole pass and four concrete public tests. Only one saw symbolic feedback for a given task. The two wrong initial submissions both occurred without feedback. Both failed public tests and were repaired on the next attempt. Since every feedback-enabled first submission was correct, speed differences could reflect anticipation, chance, model behavior or execution noise. A useful follow-up would give both agents the same faulty draft that passes the public tests.

**Search.** C and D both received symbolic feedback. The enabled side had to invoke the new optimizer first and could then edit an oversized result. It satisfied every target on its first attempt. Two manual tasks required three tries. The automatic command spent a median of 52.55 ms on optimization and verification inside Node. The wall time also includes reading and invoking the tool. Replacing manual authoring with one command explains much of the benefit. The two rounds used different problems and clock boundaries, so compare within each row only.

### Individual paired times in seconds

| Feedback task | Public | + Feedback | Search task | Manual | + Compact |
|---|---:|---:|---|---:|---:|
| T08 Cobalt | 10.186 | 7.373 | H016 | 27.722 | 5.204 |
| T06 Vela | 6.430 | 6.043 | H013 | 22.499 | 6.050 |
| T03 Sparrow | 8.729 | 6.823 | H008 | 9.121 | 3.909 |
| T12 Oriel | 6.878 | 6.491 | H023 | 6.835 | 4.620 |
| T02 Kestrel | 6.069 | 5.977 | H004 | 8.389 | 4.933 |
| T10 Reed | 15.256 | 7.653 | H018 | 7.519 | 5.867 |
| T07 Lynx | 6.840 | 6.319 | H015 | 8.941 | 5.907 |
| T05 Plover | 6.030 | 5.495 | H012 | 6.918 | 5.376 |
| T11 Quartz | 21.161 | 8.574 | H022 | 7.310 | 6.346 |
| T09 Mica | 5.833 | 5.801 | H017 | 8.056 | 6.329 |
| T04 Beryl | 6.977 | 5.553 | H011 | 10.575 | 8.674 |
| T01 Aster | 4.670 | 5.843 | H003 | 7.622 | 6.448 |

## What the checker caught

The public tests use TX bytes 00, FF, 55 and AA. All four repeat under a two-place rotation. They also exercise only four input streams. To test the gap, we flipped each of the 3,648 bits across the 12 compacted T-series images separately. The parser rejected 1,260 malformed images. Another 51 preserved the specified behavior.

Of the remaining 2,337 mutations, the public tests caught 2,228. **Both symbolic checkers caught all 109 additional errors** and independent hidden traces demonstrated a concrete failure for each. Of those, 82 were in T12. The rate depends strongly on this task mix and choice of public tests. These were deliberate mutations, separate from the six erroneous agent drafts.

For example, flipping bit 29 of T06 word 5 changes a wait from P2 to P0. Every public case passed. With TX zero and the hidden stream numbered zero, the value at tick 29 was 8 instead of 10. See [all concrete counterexamples](results/coverage.json).

## Host verification throughput

| Method | Median time per comparison | Relative throughput |
|---|---:|---:|
| Original detailed checker | 82.17 µs | 1.0× |
| Numeric checker, both programs decoded each call | 7.69 µs | 10.7× |
| Numeric checker, fixed reference prepared once | 2.24 µs | 36.8× |

Node 22.14 on Windows, Intel Core i7-12700H. Each figure is the median of nine warmed batch means. Each batch compared the 24 trial programs with their compact images 160 times each, rotating method order. The prepared case excludes the one-time reference encoding. No process launch, assembly or optimizer runtime is included. [Batch values and differential tests](results/verify.json) show the variation. The new checker was implemented after the timed interventions.

The numeric checker uses exact integer records for drive expressions, durations, sample positions, wait state and block exits. It preserves the detailed checker's conservative semantics and shares the same basic-block parser. The implementations agreed on all 16,863 differential comparisons, including 15,296 single-bit changes. This is regression evidence, not a formal proof of the new checker.

## Firmware quality

| Data set | Programs | Fit after peephole | Fit after prior search | Fit after Compact | Reached compact size target |
|---|---:|---:|---:|---:|---:|
| Feedback tasks used to develop Compact | 12 | 6 | 10 | 12 | 12 |
| Separate automatic-search trial | 12 | 5 | 10 | 12 | 12 |
| Remaining generated cases | 244 | 147 | 184 | 244 | 241 |

The earlier search looks for repeating groups with equal numbers of source instructions. Equivalent pulses split at different clock boundaries can hide repetition. Compact joins equal drive expressions between samples and uses a dynamic program over eight possible TX orientations to encode the resulting intervals. It retains TX order at waits and block exits. It tries the earlier search on both versions and keeps the smaller verified image. It may spend more host time compiling.

On the 244 held-out inputs, the median fell from 29 to 9 words and 229 images shrank. Total stored words fell from 12,716 to 2,443. H029 used 7 words for a goal of 6, H070 used 10 for 4, and H206 used 7 for 6. Targets come from feasible witness programs and may exceed the optimum. The synthetic generator deliberately takes compact loops and disguises them. Production firmware can have less repetition. See [per-program results](results/quality.json).

## Experimental protocol and limitations

- The [original plan](../TRIAL.md) motivated these pilots. Each participant began in a fresh context and completed 12 tasks in one session. Paired agents saw the same task order. The seeded assignment flipped one coin per adjacent pair of tasks, reversing the enabled side for the second task. Each agent saw six tasks per condition. Agents knew which tools were available. They were instructed to use only the gate. Hidden data was kept out of their prompts and CLI output, without OS isolation.
- Agents had five attempts and 90 seconds per task. A submission had to meet its target, pass all public and hidden tests, and pass the same symbolic contract. The clock started just before the gate printed each task. It stopped at receipt of the first successful candidate for A/B and completion of scoring for C/D, including the auto command. Unsolved times would be capped at 90 seconds. There were none. The gates recorded 26 and 28 attempts respectively. Exact model token use, total tool time and scheduling overhead were unavailable. Reported CLI calls were 26, 27, 27 and 27 for A through D. In-process service times in the logs omit command startup. No model changes were requested.
- The average paired savings were 2.260 s and 5.154 s. Approximate 95% bootstrap intervals for the **means** were 0.712–4.115 s and 1.800–10.998 s. The calculation enumerates all 46,656 resamples of the six two-task assignment blocks. A two-sided sign randomization over 64 assignments gives 0.03125 for each mean under a sharp null with no carryover. These exploratory summaries are sensitive to retries. Six blocks, recurring participants, learning and concurrent execution limit generalization. The intervals do not capture variability between new agents or machines.
- The T-series author provided wire-level expected values from protocol plans separate from the machine decoder. The H-series uses the interpreter on an independently generated witness and shares that interpreter with candidate evaluation. Its first 12 qualifying cases had 40–140 source instructions, witness sizes of 7–20 words, and a peephole result larger than the target. No Compact output entered that filter. The 244 remaining cases use the same generator. There is no independent pin oracle for that second family.
- Each task's hidden stimuli included all 256 transmit values, constant and alternating levels, and directed branch, wait, deadline and timeout inputs where applicable. Some directed streams coincide. Counts refer to executions. The longest public H-series reference ran for 9,972 clocks, within both simulation caps. Replay verifies the time and attempt limits and the required first automatic command.
- All 54 recorded programs ran in Icarus against the frozen core. Feedback accounted for 7,240 runs and 1,166,884 clocks. Search accounted for 7,840 runs and 8,028,822 clocks. The harness compared value, enables, RX, running, done and fault. It used the actual candidate interpreter on traces where an incorrect draft differed from the target. The RTL reproduced those errors. Final TX was checked in software. A separate quality sweep ran 1,072 comparisons spanning 1,209,488 RTL clocks. It overlaps the other workloads.

## Reproduce

Run from the project root with Node 22. Icarus Verilog and VVP on PATH are needed only for the optional hardware runs. Keep the frozen files byte-identical, including line endings.

The [original hardware replay inputs](frozen) are archived from `8be93a1`. The original SHA-256 values, schedules and session logs are unchanged. The two score commands use the archived core, Icarus bench and runner so that the experiment remains reproducible after adding autonomous bursts. The [current protocol regressions](../docs/verification.md) use the live core and separately check the new wrapper.

```sh
node trial/freeze.js
node trial/search-freeze.js
node trial/private/validate-corpus.js
node trial/score.js feedback
node trial/score.js search
node trial/coverage.js
node trial/quality.js
node trial/verify.js
node test/suite.js
node demo/build.js
node demo/smoke.js
```

```sh
node trial/score.js feedback --rtl
node trial/score.js search --rtl
node trial/quality.js --rtl
```

Scoring replays existing submissions. It does not recreate model timings. Add `--write` only to regenerate the corresponding result file. For fresh sessions use a clean copy without the archived `trial/sessions` directory. Use [the feedback prompt](PROMPT.txt) for A and B and [the search prompt](SEARCH-PROMPT.txt) for C and D, replacing @ with the participant letter and adjusting the path prefix for your workspace. Keep the original [session logs](sessions/) to reproduce [feedback](results/feedback.json) and [search](results/search.json). The [firmware](firmware/) folder includes all 12 T-series references, hex, binary and annotated listings.
