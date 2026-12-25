# Running firmware on the RTL

`ev_core.v` is the execution engine. `ev_top.v` wraps it as
`tt_um_easyverify` with Tiny Tapeout port names. Both modules use one
rising-edge clock. The prototype stores 64 instructions in a writable
array with asynchronous read per lane. Synthesis can map this to flip-flops and
multiplexers. A synchronous SRAM would require changes to instruction fetch.

## Pin assignment

| Port | Direction at chip | Purpose |
| --- | --- | --- |
| `ui_in[7:0]` | Input | Payload byte |
| `uio[3:0]` | Bidirectional | Protocol lines P0 through P3 |
| `uio[4]` | Input | Read select, high for status and low for RX |
| `uio[6:5]` | Input | Two-bit command. Bit 5 also selects RX B during readback |
| `uio[7]` | Input | Request, idle low |
| `uo_out[7:0]` | Output | Selected status or RX byte |

Keep `ena` high while the chip is in use. Hold `rst_n` low for at least
two clocks with request low, then bring `rst_n` high. Deselecting the
project or resetting it clears the loader. Reload before use.

| Status bit | Meaning |
| --- | --- |
| 7 | Running on at least one active lane |
| 6 | All active lanes done, including timeouts |
| 5 | WAIT timeout on at least one active lane |
| 4 | Image ready, independent of running |
| 3 | Loader error, sticky until CLEAR or reset |
| 2 | Request echo |
| 1:0 | Bytes received in the unfinished word, 0 to 3 |

## Host transaction

1. Select status. Set the command and data with request low. Hold them
   stable for at least one full engine clock before asserting request.
2. Raise request. Poll the echo until it reads high. The chip acts once
   on the synchronized rising edge, including when the command is ignored.
3. Lower request and wait for the echo to read low. Keep the payload and
   command stable during this exchange. Sample status after signals settle.

| Command | Data | Behavior |
| --- | --- | --- |
| 00 CLEAR | 0x00 | Stop, release pins, clear errors and start a new four-pin A image |
| 00 CLEAR | 0xA5 | Retain a ready, idle, pairable A image and prepare to load B |
| 00 CLEAR | 0xB0 | Enter burst mode with the loaded image or pair and empty all rows |
| 00 CLEAR | 0xB1 | Exit burst mode, keeping the loaded firmware |
| 01 PUSH | Next program byte | Append one byte while idle. Every four bytes commit one instruction, least significant byte first |
| 10 RUN | TX byte | Launch at word zero while idle. Clear RX, done, fault and pin drives |
| 11 ABORT | Unused | Stop and release pins, clearing the execution state while retaining the image |

Load a program with CLEAR (payload zero), followed by four PUSH commands per word.
For example, `0x04400003` followed by `0xc0000000` sends the bytes
`03 00 40 04 00 00 00 c0`. This drives P0 high for four clocks, then
halts while holding P0 high. Check ready, send RUN and poll done. A short
program may finish before the host sees running. With done high, check
fault, select RX, and read the result. Select status again before the
next command. RUN can reuse the same program with new TX data.

The loader rejects a 65th word at its first byte. A launch without a
complete, HALT-terminated image also sets loader error. Issue CLEAR to
recover. PUSH and RUN received while running have no effect. ABORT and
CLEAR are accepted even during a branch loop. Only load trusted programs.
The wrapper checks the final opcode but cannot detect a branch outside
the loaded region until the complete image is known. The ready bit stays low
until every target lies within the image. The loader rejects nonzero reserved
fields, illegal samples, repeats reaching before a block terminator or overlapping
another repeat, and invalid paired pin accesses. It does not check for a branch
into the interior of a repeat or prove termination. Use the host validator.

## Concurrent execution

Load A normally. For two engines, issue CLEAR with byte 0xA5 after A is ready
and idle, then push a complete B image. Both programs must limit input pin
selection and output enables to local pins 0 and 1. An illegal pairing sets
loader error. Recover with CLEAR and zero. The two other defined CLEAR
payloads select the burst behavior below. Use zero for ordinary loading.

Ordinary RUN starts both machines on the same edge with the same TX byte. They have
independent instruction stores, counters, waits, receive registers and halts.
A owns P0 and P1. B maps local 0 and 1 to P2 and P3. Drive ownership never
overlaps. A timeout releases that lane while its peer continues. ABORT stops
both, releases their outputs and preserves the loaded pair. After completion
keep request low, select RX with UIO4 low and read A with UIO5 low or B with
UIO5 high. Restore the status selection before issuing the next transaction.
Normal mode always returns A. See the [full-duplex test](../protocols/duplex/README.md)
and [host library](../host/README.md).

## Autonomous bursts

1. Load one image or a pair as above. While idle, send CLEAR with
   payload `0xB0`. Both programs stay loaded. The pins release, prior
   results become invalid and READY goes low until the first complete row.
2. PUSH between 1 and 64 rows. In single mode each byte is a row.
   In paired mode push A then B for each row. Phase is 1 while waiting
   for B and 0 otherwise. READY requires at least one row and no partial
   pair. Both lanes have the same row count and independent data.
3. RUN starts row zero on both engines. Its payload is ignored. At each
   HALT that lane records its RX byte. If rows remain, it preserves
   the output value and enable mask, loads the next TX byte, clears
   the shift-in result and counters, and executes word zero on the
   very next clock. HALT itself still occupies one clock. A WAIT timeout
   releases that lane, excludes its failing row and leaves its peer running.
4. Wait for DONE, even after FAULT. Keep request low, set UIO4 low
   and select A or B with UIO5. Set the address on UI and wait at least
   three rising edges with the address and selection stable before reading
   UO. Keep the chip clock running. A single lane always selects A.

| UI address | UO after completion |
|---|---|
| 0x00–0x3F | Raw RX byte at this index, zero beyond the successful count |
| 0x40–0x7F | Zero |
| 0x80–0xFF | Bit 7 gives that lane's timeout flag. Bits 6–0 give its successful count from 0 through 64. |

Restore UIO4 high for commands. Repeat RUN to replay the payload.
ABORT discards results, releases the pins and retains both programs
and the staged payload. Appending an idle row also invalidates previous
results and releases outputs. CLEAR 0xB0 replaces the payload. CLEAR
0xB1 restores ordinary RUN with a shared byte. Both mode commands require
valid idle firmware. Pair the images before arming a burst. A 65th row,
RUN on an empty or partial batch, an illegal mode change or an invalid
pairing sets loader error. Recover by issuing CLEAR 0x00 and reloading.
PUSH and RUN while busy remain ignored. Reset or deselection invalidates
the programs and payloads.

See the [two-stream example](../protocols/burst/README.md) and the
[independent lane and recovery checks](tb_burst.v).

## Timing assumptions

The core sees **synchronized** inputs. At wrapper clock edge N, a WAIT,
sample or branch observes the pin value captured at N minus two edges,
assuming valid setup and hold. An asynchronous transition near an edge
can add uncertainty. Allow time for pad delay, clock skew and pull-ups
in actual boards. Output changes occur after the issuing edge and cannot
be read back on that same edge. Use external pull-ups for open-drain buses.
TX mode 3 enforces open-drain behavior only on P0. Firmware must keep other
open-drain outputs at zero and use their output enables to release them.

The host uses a synchronized request with bundled command and data.
The host must honor the stability rule above. Allow settling time for
status changes and read RX after completion. The RTL model does not
establish physical timing closure or validate the clock-domain crossings
on silicon.

## Standalone pin-level test

From the `rtl` directory, run the following with Icarus Verilog.

```sh
iverilog -g2012 -s tb_host -o host.vvp ev_core.v ev_top.v tb_host.v
vvp host.vvp
```

The bench uses only the external pins. It exercises the byte loader,
request de-duplication, multi-cycle repeats, sampling, TX rotation,
open-drain operation, synchronized WAIT, timeout, branch, abort, restart
and image capacity. Exclude `tb_host.v` from synthesis.
