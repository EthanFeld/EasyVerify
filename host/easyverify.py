"""MicroPython host for tt_um_easyverify. Control callbacks use UIO[7:4] only."""
import time

RUNNING, DONE, FAULT, READY, ERROR, ECHO = 128, 64, 32, 16, 8, 4
CLEAR, PUSH, RUN, ABORT = 0, 1, 2, 3
BURST_BEGIN, BURST_END, BURST_COUNT = 0xb0, 0xb1, 0x80
BURST_CAPACITY = 64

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


class BurstFault(DeviceError):
    """Firmware WAIT failed. RX attributes contain only committed bytes."""
    def __init__(self, rx_a, rx_b, fault_a, fault_b):
        self.rx_a, self.rx_b = rx_a, rx_b
        self.fault_a, self.fault_b = fault_a, fault_b
        lanes = "A and B" if fault_a and fault_b else ("A" if fault_a else "B")
        super().__init__("burst WAIT timeout on " + lanes)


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
        self._burst_len = None  # None for ordinary RUN, zero for interrupted upload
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
        # A CLEAR can replace firmware or staged TX. Disarm any evbundle
        # before touching the bus, even if the upload subsequently fails.
        if cmd == CLEAR:
            self._evbundle_ticket = None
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
        self._burst_len = None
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
        if self._burst_len is not None:
            raise DeviceError("end_burst or reload before one-byte RUN")
        return self._launch(tx)

    def _launch(self, tx):
        if self.status() & (READY | ERROR | RUNNING) != READY:
            raise DeviceError("busy or no ready image")
        return self._command(RUN, tx)

    def _wait_done(self, status):
        start = ticks_ms()
        while not status & DONE:
            # A sequential GPIO read can straddle the RUNNING -> DONE edge.
            if not status & READY or status & ERROR:
                raise DeviceError("execution interrupted")
            if ticks_diff(ticks_ms(), start) >= self.timeout:
                self.abort()
                raise HostTimeout("execution aborted")
            status = self.status()
        return self._stable_done()

    def _stable_done(self):
        # pin_bus reads FAULT before DONE. A timeout between those pins
        # produces a transient, successful-looking DONE. Once DONE is set
        # all result bits are stable until the next command.
        status = self.status()
        if status & (READY | DONE | RUNNING | ERROR) != (READY | DONE):
            raise DeviceError("execution interrupted")
        return status

    def _execute(self, tx):
        if self._wait_done(self.start(tx)) & FAULT:
            raise DeviceError("firmware WAIT timeout")

    def _rx(self, select, address=None):
        if address is not None:
            self.write(address)
        self.control(select)
        try:
            # Indexed burst readback needs at least three engine clocks.
            sleep_us(self.delay if address is None else 3 * self.delay)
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

    def load_burst(self, tx_a, tx_b=None):
        """Stage 1..64 TX bytes per loaded lane, retaining the firmware."""
        if self._paired != (tx_b is not None):
            raise ValueError("supply one byte string per loaded lane")
        if not isinstance(tx_a, (bytes, bytearray)) or not 1 <= len(tx_a) <= BURST_CAPACITY:
            raise ValueError("expected 1..64 TX bytes")
        if self._paired and (not isinstance(tx_b, (bytes, bytearray)) or len(tx_b) != len(tx_a)):
            raise ValueError("expected equal TX lengths")
        if self.status() & (READY | ERROR | RUNNING) != READY:
            raise DeviceError("busy or no ready image")
        # Disarm both launch APIs until all rows have been acknowledged.
        self._burst_len = 0
        if self._command(CLEAR, BURST_BEGIN) != 0:
            raise DeviceError("burst setup failed")
        for i, value in enumerate(tx_a):
            status = self._command(PUSH, value)
            if self._paired:
                if status != 1:
                    raise DeviceError("expected lane B")
                status = self._command(PUSH, tx_b[i])
            if status != READY:
                raise DeviceError("incomplete burst row")
        self._burst_len = len(tx_a)

    def end_burst(self):
        """Discard payloads and restore one-byte RUN with the same firmware."""
        if not self._burst_len or self.status() & (READY | ERROR | RUNNING) != READY:
            raise DeviceError("no idle burst")
        if self._command(CLEAR, BURST_END) != READY:
            raise DeviceError("burst exit failed")
        self._burst_len = None

    def start_burst(self):
        """Launch the staged bytes without waiting for completion."""
        if not self._burst_len:
            raise DeviceError("load_burst required")
        return self._launch(0)

    def _lane_results(self, select):
        progress = self._rx(select, BURST_COUNT)
        count, failed = progress & 127, bool(progress & 128)
        if count > self._burst_len or failed != (count < self._burst_len):
            raise DeviceError("inconsistent burst count")
        data = bytearray(count)
        for i in range(count):
            data[i] = self._rx(select, i)
        return bytes(data), failed

    def _burst_results(self, status):
        a, fault_a = self._lane_results(0)
        b, fault_b = self._lane_results(2) if self._paired else (None, False)
        if bool(status & FAULT) != (fault_a or fault_b):
            raise DeviceError("inconsistent burst fault")
        if fault_a or fault_b:
            raise BurstFault(a, b, fault_a, fault_b)
        return (a, b) if self._paired else a

    def burst_results(self):
        """Read a completed burst. Raise DeviceError if it is still running."""
        if not self._burst_len or not self.status() & DONE:
            raise DeviceError("burst not complete")
        return self._burst_results(self._stable_done())

    def run_burst(self):
        """Return raw RX bytes or a pair of byte strings. Preserve the TX batch."""
        return self._burst_results(self._wait_done(self.start_burst()))
