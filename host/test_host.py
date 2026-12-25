"""Run from any directory with python -B host/test_host.py."""
import json
from pathlib import Path

import easyverify as ev

# Advance virtual time on every poll so a busy CI host cannot affect deadlines.
clock = 0
def advance(us):
    global clock
    clock += us

ev.sleep_us = advance
ev.ticks_ms = lambda: clock // 1000
ev.ticks_diff = lambda end, start: end - start

HALT = b'\x00\x00\x00\xc0'
IMAGE = b'\x03\x00\x40\x04' + HALT


class Fake:
    def __init__(self):
        self.ctrl = 1
        self.status = self.echo = 0
        self.history = []
        self.rx_reads = []
        self.after_run = []
        self.response = 64  # DONE before first poll
        self.stuck = False
        self.payload = None
        self.counts = (None, None)  # override progress registers for fault cases
        self.indexed_reads = []
        self.bad_phase = False

    def write(self, byte):
        assert not self.echo and self.ctrl < 8
        self.data = byte

    def control(self, nibble):
        if nibble >= 8:
            assert self.ctrl == nibble - 8 and not self.echo
        if self.ctrl >= 8 or self.echo:
            assert self.ctrl & 7 == nibble & 7
        self.ctrl = nibble
        self.delay = 1
        self.selected_at = clock

    def accept(self, op):
        if op == 0:
            if self.data in (0xb0, 0xb1):
                assert self.status & 16 and not self.status & 128
                self.payload = bytearray() if self.data == 0xb0 else None
                self.status = 0 if self.data == 0xb0 else 16
            else:
                assert self.data in (0, 0xa5)
                self.payload = None
                self.image_a = self.image if self.data == 0xa5 else None
                self.image = bytearray()
                self.status = 0
        elif op == 1:
            if self.payload is None:
                self.image.append(self.data)
                self.status = len(self.image) % 4
                if not self.status and self.image[-4:] == HALT:
                    self.status = 16
            else:
                self.payload.append(self.data)
                paired = self.image_a is not None
                assert len(self.payload) <= (128 if paired else 64)
                self.status = 1 if paired and len(self.payload) % 2 else 16
                if self.bad_phase:
                    self.status ^= 1
        elif op == 2:
            assert self.payload is None or self.payload and self.status & 16
            self.status = 16 | self.response
        else:
            self.status &= 31

    def indexed_read(self):
        assert self.status in (80, 112) and not self.echo
        assert clock - self.selected_at >= 3 * 1000
        lane = self.ctrl >> 1
        assert lane == 0 or (lane == 1 and self.image_a is not None)
        self.indexed_reads.append((lane, self.data))
        data = self.payload[lane::2] if self.image_a is not None else self.payload
        progress = self.counts[lane]
        if progress is None:
            progress = len(data)
        if self.data == 128:
            return progress
        # The test peer echoes A and inverts B. Never read an uncommitted slot.
        assert self.data < (progress & 127)
        return data[self.data] ^ (255 if lane else 0)

    def read(self):
        if not self.ctrl & 1:
            if self.payload is not None:
                return self.indexed_read()
            assert self.status == 80 and not self.echo
            assert self.ctrl == 0 or (self.ctrl == 2 and self.image_a is not None)
            self.rx_reads.append(self.ctrl)
            return 0x96 if self.ctrl == 0 else 0xd2
        if self.delay:
            self.delay -= 1
        elif not self.stuck and bool(self.echo) != bool(self.ctrl & 8):
            self.echo = 4 if self.ctrl & 8 else 0
            if self.echo:
                op = self.ctrl >> 1 & 3
                self.history.append((op, self.data))
                self.accept(op)
        elif not self.echo and self.ctrl == 5 and self.after_run:
            self.status = 16 | self.after_run.pop(0)
        return self.status | self.echo


def rejects(error, fn, *args):
    try:
        fn(*args)
    except error:
        return
    raise AssertionError("missing exception")


bus = Fake()
driver = ev.EasyVerify(bus.write, bus.read, bus.control, timeout_ms=20, settle_us=1000)
# Exercise the same bytes that users download. Check the packer's lane
# classification against the independent MicroPython image validator.
images = Path(__file__).resolve().parents[1] / "protocols" / "images"
manifest = json.loads((images / "manifest.json").read_text(encoding="utf-8"))
for entry in manifest:
    image = (images / entry["image"]).read_bytes()
    assert len(image) == 4 * entry["words"]
    ev.validate(image)
    if entry["pairable"]:
        ev.validate(image, paired=True)
    else:
        rejects(ValueError, ev.validate, image, True)
print("PASS", len(manifest), "packaged images, lengths and lane restrictions")

for bad in [b'', HALT[:-1], HALT * 65, bytes(4), b'\x02\0\0\x80' + HALT,
            b'\0\x22\0\0' + HALT, b'\0\0\x07\0' + HALT]:
    rejects(ValueError, driver.load, bad)
rejects(ev.DeviceError, driver.run)
assert not bus.history
driver.load(HALT * 64)
driver.load(IMAGE)
assert bus.image == IMAGE
assert bus.history[-9:] == [(0, 0)] + [(1, b) for b in IMAGE]
assert ev.reverse8(driver.run(0x43)) == 0x69
assert bus.history[-1] == (2, 0x43) and bus.ctrl == 1
for n in range(256):
    assert ev.reverse8(n) == int(format(n, '08b')[::-1], 2)
bus.response = 96
rejects(ev.DeviceError, driver.run)
# A bit-serial host can see DONE after it has already sampled FAULT low.
# The next read sees the latched fault. Never read RX in this case.
prior_reads = list(bus.rx_reads)
bus.response = ev.DONE
driver.load(IMAGE)
bus.after_run = [ev.DONE | ev.FAULT]
rejects(ev.DeviceError, driver.run)
assert not bus.after_run and bus.rx_reads == prior_reads
for invalid_status in (0, ev.DONE | ev.ERROR, ev.DONE | ev.RUNNING):
    driver.load(IMAGE)
    bus.after_run = [invalid_status]
    rejects(ev.DeviceError, driver.run)
    assert not bus.after_run and bus.rx_reads == prior_reads
driver.load(IMAGE)
bus.response = 128
driver.start()
rejects(ev.DeviceError, driver.start)
driver.abort()
assert driver.status() == 16
rejects(ev.HostTimeout, driver.run)
assert bus.history[-1] == (3, 0) and driver.status() == 16
bus.response = 8
rejects(ev.DeviceError, driver.run)
driver.load(IMAGE)
before = len(bus.history)
rejects(ev.DeviceError, driver.run_pair)
for w in (4 << 22, 8 << 22, 3 << 16, 4 << 16, 0x60000000, 0xb0000000):
    high_pin = w.to_bytes(4, 'little') + HALT
    ev.validate(high_pin)
    rejects(ValueError, driver.load_pair, high_pin, IMAGE)
    rejects(ValueError, driver.load_pair, IMAGE, high_pin)
rejects(ValueError, driver.load_pair, IMAGE, bytes(4))
assert len(bus.history) == before
listen = b'\x00\x00\x00\x58\x00\x00\x02\x00' + HALT
driver.load_pair(IMAGE, listen)
assert bus.image_a == IMAGE and bus.image == listen
assert bus.history[before:] == ([(0, 0)] + [(1, x) for x in IMAGE] +
                                [(0, 0xa5)] + [(1, x) for x in listen])
bus.response = 128
bus.after_run = [128, 64]
assert driver.run_pair(0x41) == (0x96, 0xd2)
assert bus.history[-1] == (2, 0x41) and bus.rx_reads[-2:] == [0, 2] and bus.ctrl == 1
driver.start()
driver.abort()
assert driver.status() == 16 and bus.image_a == IMAGE and bus.image == listen
bus.response = 160  # FAULT A while B is still running
bus.after_run = [160, 96]
rejects(ev.DeviceError, driver.run_pair)
assert not bus.after_run and bus.history[-1] == (2, 0)
bus.response = 128
rejects(ev.HostTimeout, driver.run_pair)
assert bus.history[-1] == (3, 0)
bus.response = 64
assert driver.run_pair() == (0x96, 0xd2)
driver.load(IMAGE)
assert bus.image_a is None
rejects(ev.DeviceError, driver.run_pair)
assert driver.run() == 0x96
bus.stuck = True
rejects(ev.HostTimeout, driver.run)
assert bus.ctrl < 8
print("PASS single and paired host validation, byte order, handshake, RX, faults, abort and timeouts")

bus = Fake()
driver = ev.EasyVerify(bus.write, bus.read, bus.control, timeout_ms=20, settle_us=1000)
rejects(ev.DeviceError, driver.run_burst)
rejects(ev.DeviceError, driver.load_burst, b'a')
driver.load(IMAGE)
before = list(bus.history)
for bad in (b'', bytes(65), [1], 3, None):
    rejects(ValueError, driver.load_burst, bad)
rejects(ValueError, driver.load_burst, b'a', b'b')
assert bus.history == before
for n in range(1, 65):
    tx = bytes(range(n))
    driver.load_burst(tx)
    assert bus.payload == tx
    rejects(ev.DeviceError, driver.run)
    rejects(ev.DeviceError, driver.burst_results)
    bus.indexed_reads.clear()
    assert driver.run_burst() == tx
    assert bus.indexed_reads == [(0, 128)] + [(0, i) for i in range(n)]
    assert bus.ctrl == 1
driver.end_burst()
assert bus.history[-1] == (0, 0xb1) and bus.image == IMAGE
assert driver.run(0x13) == 0x96
rejects(ev.DeviceError, driver.run_burst)

driver.load_pair(IMAGE, listen)
before = list(bus.history)
for bad in (None, b'', b'bb', [1]):
    rejects(ValueError, driver.load_burst, b'a', bad)
assert bus.history == before
a, b = bytearray(range(64)), bytes(range(128, 192))
driver.load_burst(a, b)
assert bus.history[len(before):] == [(0, 0xb0)] + [(1, x) for row in zip(a, b) for x in row]
assert bus.image_a == IMAGE and bus.image == listen
rejects(ev.DeviceError, driver.run_pair)
expected = (bytes(a), bytes(x ^ 255 for x in b))
for repeat in range(2):
    before = len(bus.history)
    assert driver.run_burst() == expected
    assert bus.history[before:] == [(2, 0)]
    assert driver.burst_results() == expected
    assert bus.ctrl == 1
bus.response = ev.RUNNING
driver.start_burst()
before = list(bus.history)
rejects(ev.DeviceError, driver.load_burst, a, b)
rejects(ev.DeviceError, driver.start_burst)
rejects(ev.DeviceError, driver.end_burst)
rejects(ev.DeviceError, driver.burst_results)
assert bus.history == before
driver.abort()
rejects(ev.DeviceError, driver.burst_results)
rejects(ev.HostTimeout, driver.run_burst)
assert bus.history[-1] == (3, 0)
bus.response = ev.DONE
driver.start_burst()
assert driver.burst_results() == expected

# A lane can fault while its peer continues. Also simulate split GPIO reads
# that capture a stale FAULT immediately before the last lane signals DONE.
for ca, cb in ((0, 64), (64, 63), (4, 19)):
    bus.counts = (ca | (128 if ca < 64 else 0), cb | (128 if cb < 64 else 0))
    bus.response = ev.RUNNING | ev.FAULT if ca < 64 else ev.DONE
    bus.after_run = [ev.DONE | ev.FAULT]
    try:
        driver.run_burst()
    except ev.BurstFault as e:
        assert e.rx_a == expected[0][:ca] and e.rx_b == expected[1][:cb]
        assert (e.fault_a, e.fault_b) == (ca < 64, cb < 64)
        assert bus.ctrl == 1
    else:
        raise AssertionError("missed lane fault")
bus.response = ev.DONE
for progress in (0, 63, 65, 128 | 64, 128 | 3):
    bus.counts = (progress, None)
    rejects(ev.DeviceError, driver.run_burst)
    assert bus.ctrl == 1
driver.end_burst()
assert driver.run_pair() == (0x96, 0xd2)

bus.bad_phase = True
rejects(ev.DeviceError, driver.load_burst, a, b)
rejects(ev.DeviceError, driver.start)
rejects(ev.DeviceError, driver.start_burst)
bus.bad_phase = False
driver.load(IMAGE)
driver.load_burst(b'xyz')
bus.counts = (129, None)
bus.response = ev.DONE | ev.FAULT
try:
    driver.run_burst()
except ev.BurstFault as e:
    assert e.rx_a == b'x' and e.rx_b is None and e.fault_a and not e.fault_b
else:
    raise AssertionError("missed single-lane burst fault")
bus.response = ev.DONE
driver.load(IMAGE)
assert driver.run(1) == 0x96
print("PASS burst sizes 1..64, independent paired bytes, reuse, partial results and abort")
