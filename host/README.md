# MicroPython host

[easyverify.py](easyverify.py) drives the [loader](../rtl/README.md) over
20 host signals. It assumes the caller controls project selection, clock,
reset and wiring. On a custom RP2350 board, configure these Pin lists in
ascending bit order using the board schematic.

| List | Host direction | Bus |
|---|---|---|
| `ui` | Output | UI0–7, payload |
| `uo` | Input | UO0–7, status or RX |
| `control` | Output | UIO4 status select, UIO5 and UIO6 command, UIO7 request |

Initialize request low. Keep UIO0–3 available to the peripheral. Enable the
project and provide a continuous clock. Assert active-low reset for at least
two clock edges and then release it. The default 1 µs settling interval
assumes a 60 MHz engine. Increase it if needed to cover a full clock and
the actual interface delays.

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

Run `python -B host/test_host.py` from the project root. Tests use a fake
transport with delayed echo and a virtual clock under CPython. They cover
single and paired loading, restrictions on local pins, independent RX
reads, abort, timeout and return to single mode. No board or MicroPython runtime
was available for physical validation.
