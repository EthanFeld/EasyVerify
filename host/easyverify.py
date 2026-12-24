"""MicroPython host for tt_um_easyverify. Control callbacks use UIO[7:4] only."""
import time

RUNNING, DONE, FAULT, READY, ERROR, ECHO = 128, 64, 32, 16, 8, 4
CLEAR, PUSH, RUN, ABORT = 0, 1, 2, 3

try:
    from time import ticks_ms, ticks_diff, sleep_us
except ImportError:  # CPython
    def ticks_ms():
        return int(time.monotonic() * 1000)

    def ticks_diff(end, start):
        return end - start

    def sleep_us(us):
        time.sleep(us / 1000000)


class HostTimeout(Exception):
    pass


class DeviceError(Exception):
    pass


def _byte(x):
    if not isinstance(x, int) or not 0 <= x <= 255:
        raise ValueError("expected byte")
    return x


def reverse8(x):
    """Recover a byte received LSB first into the left-shifting RX register."""
    x = _byte(x)
    result = 0
    for _ in range(8):
        result = (result << 1) | (x & 1)
        x >>= 1
    return result


def validate(image, paired=False):
    if not isinstance(image, (bytes, bytearray)) or not 4 <= len(image) <= 256 or len(image) % 4:
        raise ValueError("expected 1..64 packed little-endian words")
    words = [int.from_bytes(image[i:i+4], "little") for i in range(0, len(image), 4)]
    if words[-1] != 0xc0000000:
        raise ValueError("missing HALT")
    cuts = set()
    for i, w in enumerate(words):
        op = w >> 30
        if paired:
            if op == 0 and (w & (3 << 24) or (w >> 16 & 7) > 2):
                raise ValueError("paired STEP requires local P0/P1")
            if op in (1, 2) and (w >> 28 & 3) > 1:
                raise ValueError("paired WAIT or branch requires local P0/P1")
        if op == 0 and ((w >> 16 & 7) > 4 or (w & 0xe000 and not w & 0x1e00)):
            raise ValueError("invalid STEP")
        if op == 1 and w & 0x07ff0000:
            raise ValueError("invalid WAIT")
        if op == 2:
            if w & 0x07ffffc0 or (w & 63) >= len(words):
                raise ValueError("invalid branch")
            cuts.add(w & 63)
        if op == 3 and w != 0xc0000000:
            raise ValueError("invalid HALT")
        if op >= 2:
            cuts.add(i + 1)
    first = 0
    for i, w in enumerate(words):
        if i in cuts:
            first = i
        if w >> 30 == 0 and w & 0x1e00:
            if i - (w >> 13 & 7) < first:
                raise ValueError("overlapping repeat or crossed block boundary")
            first = i + 1


def pin_bus(ui, uo, control):
    """Return byte/nibble callbacks for preconfigured, LSB-first Pin lists."""
    if (len(ui), len(uo), len(control)) != (8, 8, 4):
        raise ValueError("need UI0..7, UO0..7, UIO4..7")

    def writer(pins):
        def write(value):
            for i, pin in enumerate(pins):
                pin.value((value >> i) & 1)
        return write

    def read():
        value = 0
        for i, pin in enumerate(uo):
            value |= pin.value() << i
        return value
    return writer(ui), read, writer(control)


class EasyVerify:
    def __init__(self, write_ui, read_uo, write_control, timeout_ms=100, settle_us=1):
        if timeout_ms <= 0 or settle_us <= 0:
            raise ValueError("positive timeout and settling interval required")
        self.write, self.read, self.control = write_ui, read_uo, write_control
        self.timeout, self.delay = timeout_ms, settle_us
        self._paired = False
        self.control(1)  # request low, status selected
        self._poll(ECHO, 0, "initial echo")

    def status(self):
        sleep_us(self.delay)
        return _byte(self.read())

    def _poll(self, mask, expected, label):
        start = ticks_ms()
        while True:
            status = self.status()
            if status & mask == expected:
                return status
            if ticks_diff(ticks_ms(), start) >= self.timeout:
                raise HostTimeout(label)

    def _command(self, cmd, payload=0):
        base = 1 | (cmd << 1)
        self.write(_byte(payload))
        self.control(base)
        sleep_us(self.delay)
        try:
            self.control(base | 8)
            self._poll(ECHO, ECHO, "echo high")
        finally:
            self.control(base)
        status = self._poll(ECHO, 0, "echo low")
        if status & ERROR:
            raise DeviceError("loader error")
        return status

    def load(self, image):
        validate(image)
        self._paired = False
        self._command(CLEAR, 0)
        self._push(image)

    def load_pair(self, image_a, image_b):
        """A owns P0/P1. B maps local P0/P1 to physical P2/P3."""
        # Check both before disturbing a running program.
        validate(image_a, paired=True)
        validate(image_b, paired=True)
        self.load(image_a)
        self._command(CLEAR, 0xa5)  # keep A, select and clear B
        self._push(image_b)
        self._paired = True

    def _push(self, image):
        for i, value in enumerate(image):
            status = self._command(PUSH, value)
            if status & 3 != (i + 1) % 4:
                raise DeviceError("unexpected loader byte phase")
        if not status & READY:
            raise DeviceError("image not ready")

    def abort(self):
        if self._command(ABORT) & (RUNNING | DONE | FAULT):
            raise DeviceError("abort failed")

    def start(self, tx=0):
        if self.status() & (READY | ERROR | RUNNING) != READY:
            raise DeviceError("busy or no ready image")
        return self._command(RUN, tx)

    def _execute(self, tx):
        status = self.start(tx)
        start = ticks_ms()
        while not status & DONE:
            # A sequential GPIO read can straddle the RUNNING -> DONE edge.
            if not status & READY or status & ERROR:
                raise DeviceError("execution interrupted")
            if ticks_diff(ticks_ms(), start) >= self.timeout:
                self.abort()
                raise HostTimeout("execution aborted")
            status = self.status()
        # pin_bus reads FAULT before DONE. A timeout between those pins
        # produces a transient, successful-looking DONE. Once DONE is set
        # all result bits are stable until the next command.
        status = self.status()
        if status & (READY | DONE | RUNNING | ERROR) != (READY | DONE):
            raise DeviceError("execution interrupted")
        if status & FAULT:
            raise DeviceError("firmware WAIT timeout")

    def _rx(self, select):
        self.control(select)
        try:
            sleep_us(self.delay)
            return _byte(self.read())
        finally:
            self.control(1)
            sleep_us(self.delay)

    def run(self, tx=0):
        self._execute(tx)
        return self._rx(0)

    def run_pair(self, tx=0):
        """Launch both lanes with one TX byte and return (raw RX A, raw RX B)."""
        if not self._paired:
            raise DeviceError("load_pair required")
        self._execute(tx)
        return self._rx(0), self._rx(2)
