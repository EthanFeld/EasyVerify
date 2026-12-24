# Blind test plan for development speed

This is an experiment design. The supplied measurements concern compilation and verification only.

**Question.** Does immediate equivalence feedback reduce time to a correct implementation or enable smaller firmware under the same time limit?

1. Freeze the RTL, instruction semantics, toolchain and starting prompts. Record versions and machine settings.
2. Have a separate designer write at least twelve small tasks using unseen wire formats. Include a reference behavior, variable response timing and a private, independently coded oracle. Keep at least half of each task's tests hidden. Check feasibility on the frozen hardware before enrolling a task.
3. Run paired sessions with the same model, token budget and available time. Each session starts clean. Randomize assignment and alternate order by task. Both arms get the assembler, simulator, conventional optimizer and identical public tests. Enable immediate symbolic equivalence feedback in only one arm. Provide both arms the same expanded reference behavior to optimize when testing feedback. Keep automatic search disabled in both arms for this comparison.
4. Run a second paired comparison with feedback available in both arms and automatic search enabled in just one. Record automatic optimizer runtime and any failures. Distinguish optimizing a supplied program from developing a protocol from a datasheet.
5. Capture each submitted candidate and its timestamp. Evaluate snapshots later using the hidden oracle and independent RTL harness. Avoid exposing hidden tests during development.

| Outcome | Reporting method |
|---|---|
| First correct program | Elapsed time to earliest passing snapshot, including reading the task |
| Unsolved tasks | Report count and time limit, with censored times retained |
| Code size | Compare words only on pairs that both solved, alongside success counts |
| Quality | Report hidden failures by category and RTL mismatches |
| Cost | Record model tokens, number of tool calls and total tool time |

Use paired per-task differences and uncertainty intervals. If either arm frequently times out, make pass rate at the fixed budget the primary comparison. Publish the task corpus, failures, raw timings and the selection rule after the blind evaluation. A fast checker alone cannot establish an improvement in development time.
