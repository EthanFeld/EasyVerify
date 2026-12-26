"""Portable device payload validation and optional Icarus loopback."""
import argparse
import binascii
import json
from pathlib import Path
import tempfile

import easyverify as ev
from evbundle import load_bundle, parse_bundle

ROOT = Path(__file__).resolve().parents[1]
HZ = 60000000
HALT = b"\x00\x00\x00\xc0"
MESSAGE = b"EasyVerify\x00\xff"


def packet(*lanes, hz=HZ):
    fields = ["easyverify-device-v1", str(hz)]
    encoded = []
    for image, tx, rx in lanes:
        encoded.append(dict(image=image.hex(), tx=tx.hex(), rx=rx))
        fields.extend((image.hex(), tx.hex(), rx))
    text = "\n".join(fields) + "\n"
    return dict(format=fields[0], clockHz=hz, lanes=encoded,
                crc32="%08x" % binascii.crc32(text.encode("ascii")))


def rejects(fn, *args, error=ValueError):
    try:
        fn(*args)
    except error:
        return
    raise AssertionError("expected " + error.__name__)


class Device:
    def __init__(self):
        self.events = []
        self.fail = False

    def load(self, a):
        self.events.append(("load", a))

    def load_pair(self, a, b):
        self.events.append(("pair", a, b))

    def load_burst(self, *args):
        self.events.append(("burst", *args))
        if self.fail:
            raise ev.DeviceError("simulated incomplete upload")
        self.tx = args

    def run_burst(self):
        self.events.append(("run",))
        if self.fail:
            raise ev.BurstFault(self.tx[0], self.tx[1][:1], False, True)
        return self.tx if len(self.tx) == 2 else self.tx[0]


def test():
    dev = Device()
    a, b = b"\x41\xff", b"\x02\x03"
    first, second = (HALT, a, "raw"), (HALT, b, "reverse8")
    base = packet(first, second)
    text = json.dumps(base)
    rejects(parse_bundle, text, 27000000)
    rejects(parse_bundle, text, True)
    for bad in (None, [], "", "{", "[]", "true", b"\xff", text + " " * 4096,
                text.replace('"image":', '"image":"00","image":')):
        rejects(parse_bundle, bad)
    for key, val in (
        ("format", "easyverify-device-v2"), ("lanes", []), ("lanes", [None]),
        ("lanes", base["lanes"] * 2), ("clockHz", True), ("clockHz", "60000000"),
        ("clockHz", 0), ("clockHz", HZ + 1), ("clockHz", 2**32),
        ("crc32", 0), ("crc32", "00000000"), ("unknown", 1),
    ):
        rejects(parse_bundle, json.dumps(dict(base, **{key: val})))
    for key, val in (
        ("image", 0), ("image", "000000C0"), ("image", "c"),
        ("tx", []), ("tx", "zz"), ("tx", "4200"), ("rx", None),
        ("rx", "raw"), ("extra", 1),
    ):
        bad = packet(first, second)
        bad["lanes"][1][key] = val
        rejects(parse_bundle, json.dumps(bad))
    # These variants carry valid checksums. Structural validation must
    # still reject them before a first CLEAR can disturb the live device.
    pin2 = (4 << 22).to_bytes(4, "little") + HALT
    for lane in (
        (pin2, b, "raw"), (bytes(4), b, "raw"), (HALT * 65, b, "raw"),
        (HALT, b, "nibble"), (HALT, b"", "raw"), (HALT, b[:1], "raw"),
        (HALT, bytes(65), "raw"),
    ):
        rejects(parse_bundle, json.dumps(packet(first, lane)))
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / "device.json"
        f.write_text(text, encoding="utf-8")
        pair = load_bundle(f, expected_clock_hz=HZ)
        f.write_text(text + " " * 4096, encoding="utf-8")
        rejects(load_bundle, f)
    assert pair.clock_hz == HZ and pair.lane_count == 2 and pair.rows == 2
    rejects(pair.run, dev, error=ev.DeviceError)
    assert dev.events == []
    pair.stage(dev)
    assert dev.events == [("pair", HALT, HALT), ("burst", a, b)]
    rejects(pair.run, Device(), error=ev.DeviceError)
    assert pair.run(dev) == (a, b"\x40\xc0")
    assert pair.run(dev) == (a, b"\x40\xc0")
    dev.fail = True
    try:
        pair.run(dev)
    except ev.BurstFault as exc:
        assert not exc.fault_a and exc.fault_b and exc.rx_b == b[:1]
        assert pair.decode(exc.rx_a, exc.rx_b) == (a, b"\x40")
    else:
        raise AssertionError("missing burst fault")
    rejects(pair.stage, dev, error=ev.DeviceError)
    rejects(pair.run, dev, error=ev.DeviceError)
    rejects(pair.decode, a)
    rejects(pair.decode, a, bytes(3))
    dev.fail = False
    pair.stage(dev)
    replacement = parse_bundle(text)
    replacement.stage(dev)
    rejects(pair.run, dev, error=ev.DeviceError)
    dev.fail = True
    rejects(pair.stage, dev, error=ev.DeviceError)
    rejects(replacement.run, dev, error=ev.DeviceError)
    dev.fail = False
    for n in range(1, 65):
        tx = bytes(range(n))
        one = parse_bundle(json.dumps(packet((pin2, tx, "raw"))).encode())
        one.stage(dev)
        assert dev.events[-2:] == [("load", pin2), ("burst", tx)]
        assert one.run(dev) == tx
        rejects(one.decode, tx, tx)
    print("PASS device CRC, clock, lane validation, 64 burst lengths, replay and partial fault")


def rtl_loopback(device_json, spi_json):
    from test_rtl import Bridge, run
    images = ROOT / "protocols" / "images"
    if device_json:
        uart = load_bundle(device_json, HZ)
    else:
        def image(role):
            return (images / ("uart-" + role + "-115200.bin")).read_bytes()
        uart = parse_bundle(json.dumps(packet((image("tx"), MESSAGE, "raw"),
                                               (image("rx"), bytes(len(MESSAGE)), "reverse8"))), HZ)
    data = bytes.fromhex("a55a00ff")
    if spi_json:
        spi = load_bundle(spi_json, HZ)
    else:
        spi = parse_bundle(json.dumps(packet(((images / "spi-mode0.bin").read_bytes(), data, "raw"))), HZ)

    def bench(proc):
        bus = Bridge(proc)
        ev.sleep_us = bus.tick
        ev.ticks_ms = lambda: bus.elapsed // 1000
        dev = ev.EasyVerify(bus.write, bus.read, bus.control, settle_us=60)
        uart.stage(dev)
        assert uart.run(dev) == (bytes(len(MESSAGE)), MESSAGE)
        spi.stage(dev)
        rejects(uart.run, dev, error=ev.DeviceError)
        assert spi.run(dev) == data
        # Use one virtual clock per sleep unit for the shorter programs.
        dev.delay = 1
        loop = b"".join(w.to_bytes(4, "little") for w in (0x00600002, 0x00692e00, 0xc0000000))
        a, b = bytes(range(64)), bytes(range(192, 256))
        single = parse_bundle(json.dumps(packet((loop, a, "raw"))))
        # A low-level replacement must invalidate the previous bundle,
        # even if the new length and lane layout are identical.
        for method, args in ((dev.load_burst, (b,)), (dev.end_burst, ()),
                             (dev.load, (loop,)), (dev.load_pair, (loop, loop))):
            single.stage(dev)
            method(*args)
            rejects(single.run, dev, error=ev.DeviceError)
        single.stage(dev)
        assert single.run(dev) == a
        # Pull P1 low in row two. Lane A's third WAIT must fault while B continues.
        stalled = (0x5800000f).to_bytes(4, "little") + loop
        pair = parse_bundle(json.dumps(packet((stalled, a, "reverse8"), (loop, b, "raw"))))
        pair.stage(dev)
        cutoff = bus.elapsed + 50

        def step(clocks):
            if bus.elapsed >= cutoff:
                bus.peer = 0
            bus.tick(clocks)
        ev.sleep_us = step
        try:
            pair.run(dev)
        except ev.BurstFault as exc:
            assert exc.fault_a and not exc.fault_b
            assert (exc.rx_a, exc.rx_b) == (a[:2], b)
            assert pair.decode(exc.rx_a, exc.rx_b) == (b"\x00\x80", b)
        else:
            raise AssertionError("RTL did not signal a partial fault")
        print("PASS RTL device bundles, paired UART, SPI, 64-byte loopback and partial fault")

    run(bench)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--rtl", nargs="?", const="", metavar="DEVICE_JSON",
                        help="also run the UART loopback starter through the RTL")
    parser.add_argument("--spi", metavar="SPI_JSON", help="use the generated SPI starter in the RTL test")
    options = parser.parse_args()
    test()
    if options.rtl is not None or options.spi:
        rtl_loopback(options.rtl, options.spi)
