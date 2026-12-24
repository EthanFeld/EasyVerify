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

    def read(self):
        if not self.ctrl & 1:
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
                if op == 0:
                    assert self.data in (0, 0xa5)
                    self.image_a = self.image if self.data == 0xa5 else None
                    self.image = bytearray()
                    self.status = 0
                elif op == 1:
                    self.image.append(self.data)
                    self.status = len(self.image) % 4
                    if not self.status and self.image[-4:] == HALT:
                        self.status = 16
                elif op == 2:
                    self.status = 16 | self.response
                else:
                    self.status &= 31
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
