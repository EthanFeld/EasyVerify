# 101 sigrok decoders on a frozen chip

Open the [standalone explorer](../../demo/sigrok/index.html) in a browser after downloading it. Select **usb_request** to see six USB packets complete SET_ADDRESS 37, or **ds243x** to see a 1-Wire scratchpad write pass CRC16. Select an annotation to inspect the corresponding pin transitions, source, machine words and burst data.

| Measurement | Result |
|---|---:|
| Distinct final upstream decoder IDs with a matching annotation | 101 / 101 |
| Different first-stage logic decoders used in those stacks | 45 |
| Direct logic cases / cases decoded through a stack | 44 / 57 |
| Unchanged EasyVerify wrappers needed per case | 1 |
| Distinct instruction binaries among the 101 cases | 94 |
| Ordinary / single-lane burst / paired burst cases | 90 / 7 / 4 |
| Largest image per lane / largest row count | 58 / 45 |
| Sample clocks across the 101 positive runs | 149,500 |
| Cases where an idle trace fails to produce the required annotation | 101 |
| Additional changed transactions with a new annotation and the old one absent | 40 / 40 |

The count refers to distinct decoder IDs. SPI alone supports 22 peripheral decoders here, in addition to the SPI decoder itself. Some IDs describe signaling or measurement, such as PWM or Gray code. The 45 first-stage decoders include OOK, which feeds two higher-level decoders without being scored separately. All cases are authored examples, selected with knowledge of the decoders. For the separate blind trial see [30 contracts](../blind).

## Reproduce

Use Node.js 22, Python 3.11 or later, Git, Icarus Verilog and vvp. Add Yosys and Z3 for the proof. Set `PYTHON` to a Python executable if needed.

```sh
node challenge/sigrok/fetch.js
node challenge/sigrok/run.js --group uart
node challenge/sigrok/run.js --check --prove
```

The installer checks out [upstream libsigrokdecode](https://github.com/sigrokproject/libsigrokdecode/tree/71f451443029322d57376214c330b518efd84f88/decoders) under ignored `out/`. Alternatively set `SIGROK_PD` to that checkout's `decoders` directory. The runner verifies all 288 Python files against [the locked Git blob IDs](lock.json) and copies those exact bytes into each run's `decoders/` directory. Upstream sources retain their own licenses and stay outside the submitted tree.

The offline viewer keeps every annotation. Running only the locked modules prevents an optional EDID vendor table from changing the displayed name. The Gray code fixture spaces edges 20 samples apart at 10,240 Hz. The interval of 1/512 second is exact in binary, so Python 3.11 and 3.14 report the same average frequency.

The check compares [positive results](results.json), [changed transactions](controls.json) and the [standalone viewer](../../demo/sigrok) with a fresh run. Choose **Change one byte** in the viewer to see a second RTL run. Use `--save` to intentionally refresh the two result files, then `node demo/sigrok/build.js --from RUN_DIRECTORY` to repack the viewer. The printed run directory contains the assembly and binary for every case, the exact burst bytes, raw pad logs, run-length captures in `traces.json`, and every final-decoder annotation in `decoded.json`. Changed cases are in the `controls` subdirectory.

## What the checks establish

1. The [fixture builders](wire.js) describe a digital transaction and compile it to one or more 32-bit instructions per operation. Short programs use literal holds and hardware loops. For longer cases a serializer places eight logic cells in each burst byte. Its last hold is one tick shorter to account for the HALT clock. Two simultaneous serializers use the chip's paired lanes. The 1-Wire program instead branches on its first driven bit, selecting reset/presence or four data slots.
2. The [pin bench](../pads.v) loads the binary through the public port, optionally loads the row bytes and issues RUN. It observes the real RTL drive and enable pins. The [runner](run.js) verifies all transitions on mapped channels, the drive mask, final hold, completion and fault status. It feeds only those measured levels into decoding. It also checks that the generated hex listing matches the exact binary used for the proof.
3. [A Python adapter](decode.py) implements the subset of the sigrokdecode v3 event API needed by these fixtures. It supplies samples and channel metadata, services wait predicates, forwards stacked outputs and records annotations. The pinned upstream Python modules do the decoding. The recorded results use this adapter. An optional `--native` switch runs sigrok-cli instead when installed. The native path has separate runtime dependencies and was not exercised for the recorded results.
4. Every decoder must report a particular value or event and reject a constant input. [Extra predicates](oracles.js) check additional fields or forbidden errors on 62 IDs. The 40 altered cases include corrupt LIN and Modbus checksums, an unexpected SBUS footer and a changed SPI flash byte. Each requires a specific new annotation and loses an original annotation. An exception, missing module or silent bus fails the run.
5. With `--prove`, the [translation validator](../../formal/translation) reads each generated source and emitted binary independently. It checks the firmware for all TX bytes and sampled pin histories. This covers the serializer instructions. The separate pad replay tests their particular burst data. Run the common core and loader theorems from the proof guide to complete the chain.

## Scope

Each fixture uses its own digital clock rate. The suite replays complete logic signals, including replies, handshakes and clock levels where applicable. The I²C case, for example, reproduces controller and peripheral traffic as levels rather than arbitrating a live open-drain bus. The evidence covers the selected fields and transactions. It makes no claim of implementing every state of 101 devices, running all traces together, passing electrical compliance or sustaining every rate at a fixed 60 MHz clock. The [USB](../../protocols/usb), [I²C](../../protocols/i2c) and [Ethernet](../../protocols/ethernet) experiments test additional interactions with digital peers.
