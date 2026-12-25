# Before the draw

What could someone add to the chip after the gates have been fixed? Start from
[the public design](https://github.com/EthanFeld/EasyVerify/tree/e6abe648d8edd127b446b3f72a11e88cd9315461)
that passed [Tiny Tapeout](https://github.com/EthanFeld/EasyVerify/actions/runs/51735538056).
Lock the RTL, layout configuration, assembler, optimizer and equivalence checker
by their Git blob IDs. [draw.js](draw.js) lists 16 specific wire tasks, chosen
by the project, ranging from a line code to a peripheral. Scope each claim to
the named operation. Do not count a line code as a complete protocol stack.

## Selection rule

Publish this plan and the script together on the verified-flexibility branch.
Use the numeric GitHub Actions run ID assigned to the first push-triggered
**gds** workflow for the commit that adds this plan. That ID is assigned by
GitHub after the pool is written. Sort the SHA-256 digests of
`frozenCommit/runID/name` and take the lowest twelve. Reproduce with
`node challenge/draw.js RUN_ID`. This is a reproducible sample from a
self-selected pool. GitHub run numbers are predictable to some degree.
There is no claim of independent judging or unbiased protocol coverage.

## Pass conditions

For every selected task, publish a pass, a partial result or a failure.
No substitutes. A pass requires firmware that fits the existing memories,
a launch via the public Tiny Tapeout ports in RTL simulation, and a check
of timing and payload or response against an external expectation. Include
a failing control for each monitor. Host-side frame construction is allowed
and must be disclosed. No intervention during an exchange. Record any
external pull-ups or idle intervals, limited packet lengths and other
assumptions. Simulating digital pins says nothing about physical peripherals.
