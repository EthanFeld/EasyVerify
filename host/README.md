# MicroPython host

[easyverify.py](easyverify.py) drives the [loader](../rtl/README.md) over
20 host signals. It assumes the caller controls project selection, clock,
reset and wiring. On a custom RP2350 board, configure these Pin lists in
ascending bit order using the board schematic.

| List | Host direction | Bus |
|---|---|---|
| `ui` | Output | UI0-7, payload or burst read address |
| `uo` | Input | UO0–7, status or RX |
| `control` | Output | UIO4 status select, UIO5 and UIO6 command, UIO7 request |

Initialize request low. Keep UIO0–3 available to the peripheral. Enable the
project and provide a continuous clock. Assert active-low reset for at least
two clock edges and then release it. The default 1 µs settling interval
assumes a 60 MHz engine. Increase it if needed to cover a full clock and
the actual interface delays.

### Deploy a project with one device file

Build the paired UART starter with Node.js 22 from the repository root.
The project runner compiles and checks the firmware without accessing a device.

```sh
node ev.js init out/uart --template uart
node ev.js run out/uart
```

Copy `out/uart/out/easyverify/device.json`, [evbundle.py](evbundle.py)
and [easyverify.py](easyverify.py) to the host. The JSON carries both
programs, their staged bytes and each lane's RX bit order. For the UART
loopback, use P0 to P3 with idle-high bias and no other driver.

```python
from easyverify import EasyVerify, BurstFault, pin_bus
from evbundle import load_bundle

# Validate the packet before opening the device. Supply the actual clock.
bundle = load_bundle("device.json", expected_clock_hz=60000000)
dev = EasyVerify(*pin_bus(ui, uo, control), timeout_ms=100)
bundle.stage(dev)                    # Replace firmware and upload TX, no launch
try:
    sent, received = bundle.run(dev)
    assert sent == bytes(12)         # UART TX lane does not sample
    assert received == b"EasyVerify\x00\xff"
except BurstFault as exc:
    print("Fault flags", exc.fault_a, exc.fault_b)
    print("Completed data", bundle.decode(exc.rx_a, exc.rx_b))
    raise
```

Each call to `run` starts the same burst. A single lane returns bytes,
a pair returns two byte strings. The bundle applies `reverse8` only on
lanes that request it. A firmware WAIT fault retains the original raw
prefixes in the exception. `decode` handles unequal prefix lengths.
Directly loading firmware, changing the burst or staging another bundle
disarms the previous bundle on that driver. Use one driver per device.
After an external reset, stage the bundle again.

`parse_bundle(text, expected_clock_hz=...)` accepts JSON text or bytes
already in memory. Both entry points check the v1 fields, clock, lane
compatibility, 1–64 rows and CRC before any upload. The clock argument
checks metadata against a value supplied by the caller. The host does
not measure the device clock. The parser limits a file to 4,096 bytes.
Only deploy trusted, verified builds. CRC detects accidental corruption
and provides no evidence of origin.

The [encoder](../sdk/codec.js) writes lowercase hex for the packed
little-endian image and TX bytes. CRC-32/ISO-HDLC covers the ASCII
format string `easyverify-device-v1`, decimal clock rate and each lane's
image, TX and RX convention in A then B order. Each field ends in a
single LF, including the last. JSON spacing and field order are immaterial.

### Load individual binaries

From the project root, build the binaries and transfer them with
`easyverify.py` to the host.

```sh
node ev.js compact protocols/serial/uart-tx-115200.ev out/tx
node ev.js compact protocols/serial/uart-rx-115200.ev out/rx
```

```python
from easyverify import EasyVerify, pin_bus, reverse8

# ui, uo and control are the preconfigured machine.Pin lists described above.
dev = EasyVerify(*pin_bus(ui, uo, control), timeout_ms=100)
with open("tx.bin", "rb") as f:
    dev.load(f.read())
dev.run(0x41)                     # P0 sends A, LSB first
with open("rx.bin", "rb") as f:
    dev.load(f.read())
value = reverse8(dev.run())       # P1 receives one LSB-first byte
dev.start()                       # arm another receive without blocking
dev.abort()                       # release pins and retain the image
```

### Simultaneous UART TX and RX

Use the paired RTL for this example. The original single-engine wrapper
cannot distinguish the paired load command from CLEAR. Both programs run
at 115200 baud nominal with the same 60 MHz core clock.

```python
with open("tx.bin", "rb") as f:
    tx_image = f.read()
with open("rx.bin", "rb") as f:
    rx_image = f.read()
dev.load_pair(tx_image, rx_image)
raw_a, raw_b = dev.run_pair(0x41)
received = reverse8(raw_b)
```

Lane A sends 0x41 on physical P0 while lane B listens on physical P3. For a
loopback test, connect P0 to P3 with no other driver and provide idle-high
bias during release. Expect raw B = 0x82 and decoded B = 0x41. The TX
program leaves raw A zero. Both lanes receive the same launch byte.

Each image can use only its own local P0 and P1. A keeps those pin numbers.
B maps them to physical P2 and P3. The driver validates both images before
issuing a normal CLEAR with zero payload, pushing A, issuing CLEAR with
payload 0xA5 to retain A and select B, then pushing B. It checks byte
phase and ready for each image. Calling `load` restores single mode.

Running means either lane is busy. Done requires both lanes. A WAIT timeout
releases the affected lane and sets fault. The other continues until it
finishes or the host aborts. On completion, `run_pair` raises `DeviceError`
if either failed. Otherwise it returns both raw bytes by reading control
nibbles 0 and 2 (UIO4 low, UIO5 selects the lane). Host execution timeout
or explicit `abort()` stops both lanes and preserves both programs.

### Concurrent I2C register read and UART receive

Transfer `combined-400.bin` and `uart-rx-115200.bin` from
[the image directory](../protocols/images) to the host. Connect SDA to P0,
SCL to P1 and the UART sender to P3. Both I2C lines need pull-ups. Use a
device whose register 0 is readable with the documented I2C sequence.
The following example assumes seven-bit address 0x40. The UART peer must
start its byte after the receiver is armed and before the WAIT expires.

```python
with open("combined-400.bin", "rb") as f:
    i2c = f.read()
with open("uart-rx-115200.bin", "rb") as f:
    uart = f.read()
dev.load_pair(i2c, uart)
register, raw_b = dev.run_pair(0x40 << 1)
received = reverse8(raw_b)
```

The UART receiver ignores the shared launch byte. The I2C controller uses
it for the write address, then issues a repeated START for the read.
The [mixed RTL test](../rtl/tb_mixed.v) drives both peers without a board.
Either fault makes `run_pair` raise, even if the other lane succeeded.

### One launch for up to 64 transfers per lane

Load the firmware once. Use `load_burst` to supply a byte string of 1 to 64
TX values per lane. A pair takes two equally long strings with independent
contents. At each HALT the chip saves that lane's raw RX and, if more rows
remain, loads the next TX and returns to word zero. The pins keep their
last drive until the next firmware step changes them. Each lane advances
at its own pace. Only the first row starts in lockstep.

For example, put two I²C targets with readable register zero at addresses
0x40 and 0x41 on P0/P1 with external pull-ups. Attach a 115200-baud UART
receiver to P2. Use these files from [the image directory](../protocols/images).

```python
from easyverify import BurstFault

with open("combined-400.bin", "rb") as f:
    i2c = f.read()
with open("uart-tx-115200.bin", "rb") as f:
    uart_tx = f.read()
dev.load_pair(i2c, uart_tx)
dev.load_burst(bytes([0x40 << 1, 0x41 << 1]) * 32, b"AB" * 32)
try:
    registers, uart_raw = dev.run_burst()
    print(registers[0::2], registers[1::2])
except BurstFault as exc:
    print("Completed rows", len(exc.rx_a), len(exc.rx_b))
    print("Timeout flags", exc.fault_a, exc.fault_b)
```

One RUN now asks the two devices for 32 readings each while the UART sends
64 bytes. The UART sends the preloaded message independently of the sensor
data. Its firmware never samples, so its raw results are all zero. If I²C
stalls or times out, the UART can still finish. This example assumes the
targets tolerate back-to-back transactions and do not need a delay between
readings. Firmware must supply every required inter-frame gap.

For a single lane, use `dev.load(image)`, then `dev.load_burst(b"Hello")`.
`dev.run_burst()` returns one byte string, or a pair of byte strings after
`load_pair`. An RX byte is the raw register at HALT. Apply `reverse8` to
each result when receiving LSB first. A UART RX program still needs one TX
placeholder per byte, such as `bytes(64)`.

| Call | Effect |
|---|---|
| `load_burst(a, b=None)` | Replace payloads without reloading firmware. Send CLEAR 0xB0, then PUSH each row in A, B order or A alone. |
| `run_burst()` | Launch and wait. Repeat the call to replay the same payloads. |
| `start_burst()` | Launch without blocking. Poll bit 6 of `dev.status()` with a host deadline, then call `burst_results()`. |
| `burst_results()` | Read completed results again. Raises `DeviceError` if still running. |
| `abort()` | Stop both lanes, release outputs and discard the results. Firmware and staged TX survive. |
| `end_burst()` | Send CLEAR 0xB1 while idle to discard the batch and restore ordinary `run` and `run_pair`. |

Firmware WAIT timeout raises `BurstFault`, a `DeviceError` subclass. It
retains the successful prefixes in `rx_a` and `rx_b` and identifies each
failed lane with `fault_a` and `fault_b`. For a single lane, `rx_b` is
`None` and `fault_b` is false. The first failed row has index equal to
the length of that lane's prefix. By contrast, a blocking host deadline
expires with `HostTimeout` and ABORT. Budget the deadline for the entire
batch, including any expected clock stretching.

During burst readback the driver leaves request low, selects RX with UIO4
low and selects lane B with UIO5 high. UI=0x80 reads the timeout bit and
seven-bit completion count. UI=0..63 selects a stored result. The driver
waits three settling intervals after selecting each address and reads only
committed slots. Keep the core clock running through readback.

### Timing and errors

The receiver must see idle high and then a start bit. Each initial WAIT
allows about 1.09 ms at 60 MHz. Arrange for the sender to transmit within
that window. The 100 ms host timeout cannot extend a firmware WAIT.

For a different transport, construct `EasyVerify(write_ui, read_uo, write_control)`.
The callbacks write a byte, read a byte and write a nibble respectively.
Control bit 0 maps to UIO4 and bit 3 to UIO7. The driver holds command
and payload stable through both echo edges. Use one caller at a time.

- `load` checks size, alignment, HALT, reserved fields, branches and repeat
  boundaries before CLEAR. Use trusted images. Loops can still run forever.
- `status()` returns the raw [status byte](../rtl/README.md#pin-assignment).
  After seeing DONE, `run` and `run_pair` read status again before trusting
  RX. A timeout can occur between sequential reads of FAULT and DONE.
  The second read captures both flags after completion. `DeviceError`
  reports invalid state, loader rejection or firmware timeout.
- `HostTimeout` on execution triggers ABORT. An echo timeout means the
  command outcome is unknown. Restore the clock, reset and reload before
  issuing more commands. Reset also clears the image.

### Checking the host against the chip

Run both commands with CPython from the project root.

```sh
python -B host/test_host.py
python -B host/test_rtl.py
```

The first uses a fake transport with delayed echo and a virtual clock. It
covers all 64 batch lengths, single and paired loading, validation, split
GPIO reads, abort, timeout and mode changes.

The second needs Icarus Verilog and VVP on PATH. It connects the Python
driver directly to the simulated top-level pins. The test loops back 64
different bytes on each lane, refills with one byte and replays after
ABORT. It then stalls A after its second successful row and checks that B
returns all 64 bytes. Finally it loads the packaged UART TX and RX images,
connects P0 to P3, and recovers `EasyVerify` followed by 0x00 and 0xFF on
the receive lane. These are digital checks. Board timing and MicroPython
GPIO behavior still need physical validation.

To test the generated UART and SPI projects through the simulated pins,
use the UART build above and a second project for SPI.

```sh
node ev.js init out/spi --template spi
node ev.js run out/spi
python -B host/test_bundle.py --rtl out/uart/out/easyverify/device.json --spi out/spi/out/easyverify/device.json
```

Run `python -B host/test_bundle.py` for parsing and staging checks alone.
Adding `--rtl` without paths uses the packaged images. The RTL test also
checks a driver refill, single-lane loopback and a WAIT timeout with two
committed bytes on one lane and all 64 on its peer.
