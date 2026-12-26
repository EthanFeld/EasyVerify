# Reprogram one chip 154 times

The [physical run](EVB-20261226204909898.json) passed all **154** scored
requests after a separate ping. Every program and external pin schedule
arrived over UART after the FPGA was programmed. The FPGA contains no
expected answer table and never branches on the task ID.

| What was loaded | What the independent judge observed |
|---|---|
| 22 transmit and eight receive operations, four inputs per task | 120 correct executions, including 90 held-out inputs |
| 30 deliberately damaged images | 30 violations of the original contract |
| Four programs with their expected peers removed | Four faults and no pin driven |

The hardware returned 3,806 timestamped records including first samples
over 198,711 execution clocks. Every result matched the standalone RTL
prediction. The [judge](../../../challenge/blind/oracle.js) also checks
the measured pin traces and readback directly. A match on a damaged
program means the board reproduced the defect and the judge caught it.

One [unchanged ASIC wrapper](../../../src/tt_um_easyverify.v) runs
at **60 MHz** throughout. The FPGA harness supplies a digital peer
and records the wrapper's drive and output enable signals. This checks
the exact number of core clocks even when the intended physical rate
requires a different clock. The UART is external. No optical modules,
sensors, DACs or protocol cables were connected. See [scope by
operation](../../../challenge/blind/METHOD.md).

## Reproduce

Use Node 22. The first command needs no simulator. The others require
Icarus Verilog and vvp. Run from the repository root.

```sh
node fpga/tang20k/blind/check.js
node fpga/tang20k/blind/vectors.js
node fpga/tang20k/blind/sim.js
```

The [checker](check.js) verifies the capture and input hashes, frame
lengths, XORs and sequence. It expands the hardware observations and
calls the contract judge. The [vector builder](vectors.js) independently
regenerates the predictions by running the frozen RTL through its public
interface. The [bench test](tb_bench.sv) checks the FPGA harness with
those inputs and four transport controls. It also runs a complete UART
request and reply in simulation.

On Windows run `./fpga/tang20k/blind/build.ps1 -Tag mytrial`. Select
GW2AR-18C and SRAM Program for
`out/tang-blind/mytrial/impl/pnr/easyverify.fs`. Keep [capture.html](capture.html),
[capture.js](capture.js) and [vectors-browser.js](vectors-browser.js)
together. In a Web Serial browser connect to the debugger UART B,
confirm the ping, run all, save JSON and disconnect. Pass the saved
filename to check.js. A paused clean run can be resumed. The recorded
[EVB01 run](run.json) required no retries or resumes. Gowin reported
generic clock routing and four width warnings on bounded UART counters.
The routed design met its 60 MHz constraint.

## Transport

Both directions start with ASCII EVB and a byte tag, and end in a
bytewise XOR over the preceding bytes. Multibyte fields are little-endian.
At 115200 baud, 8N1, send one complete frame and wait for the full
response. The first ping repeats the first task and is excluded from
the result.

* Request after tag — word count (1–64), TX byte, input change count
  (0–32), initial pin levels, packed 32-bit words, then changes. Each
  change contains a 16-bit tick and a byte of input levels.
* Response after tag — flags, RX byte, 16-bit runtime, event count,
  then events. Each event contains a 16-bit tick and a byte with enables
  in its high nibble and driven values in the low nibble. Undriven
  values are zero. Flags 1, 2, 4 and 8 indicate execution fault, bad
  frame/image, event overflow and watchdog expiry.

There are at most 128 output events including the initial state at tick
zero. The fixture accepts single-row programs and waits up to 65,535
ticks. Validating the UART checksum alone cannot tell whether a program
implements its intended operation.
