"""Load an EasyVerify device.json on CPython or MicroPython, without hardware I/O."""
try:
    import json
except ImportError:
    import ujson as json
try:
    from binascii import unhexlify
except ImportError:
    from ubinascii import unhexlify

if globals().get("__package__"):
    from .easyverify import BURST_CAPACITY, DeviceError, reverse8, validate
else:  # Flat files copied to a microcontroller
    from easyverify import BURST_CAPACITY, DeviceError, reverse8, validate

_FORMAT = "easyverify-device-v1"
_MAX_FILE = 4096


def _crc32(text):
    # CRC-32/ISO-HDLC. Some MicroPython ports lack binascii.crc32.
    crc = 0xffffffff
    for byte in text.encode():
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0xedb88320 if crc & 1 else 0)
    return "%08x" % (crc ^ 0xffffffff)


def _fields(obj, names):
    if not isinstance(obj, dict) or len(obj) != len(names) or any(k not in obj for k in names):
        raise ValueError("expected exactly " + ", ".join(names))


def _bytes(value, max_len, name):
    if (not isinstance(value, str) or not 0 < len(value) <= 2 * max_len or len(value) % 2
            or any(c not in "0123456789abcdef" for c in value)):
        raise ValueError(name + " must contain lowercase hex bytes")
    return unhexlify(value.encode())


def _clock(hz):
    if type(hz) is not int or not 1 <= hz <= 0xffffffff:
        raise ValueError("clockHz must be a positive uint32")
    return hz


def load_bundle(path, expected_clock_hz=None):
    """Read a bounded JSON file. Supply the actual clock to reject mismatches."""
    with open(path, "rb") as f:
        return parse_bundle(f.read(_MAX_FILE + 1), expected_clock_hz)


def parse_bundle(payload, expected_clock_hz=None):
    """Validate a JSON string or byte string before issuing any device commands."""
    if not isinstance(payload, (str, bytes)) or not 0 < len(payload) <= _MAX_FILE:
        raise ValueError("expected 1..4096 bytes of device JSON")
    if isinstance(payload, bytes):
        payload = payload.decode("utf-8")
    obj = json.loads(payload)
    _fields(obj, ("format", "clockHz", "lanes", "crc32"))
    if obj["format"] != _FORMAT:
        raise ValueError("unsupported device format")
    hz = _clock(obj["clockHz"])
    if expected_clock_hz is not None and _clock(expected_clock_hz) != hz:
        raise ValueError("device clock does not match clockHz")
    lanes = obj["lanes"]
    if not isinstance(lanes, list) or len(lanes) not in (1, 2):
        raise ValueError("expected one or two lanes")
    # Every v1 string is a fixed token or hex. A literal ':' can only
    # separate a key and value, even on ports that collapse duplicate keys.
    if payload.count(":") != 4 + 3 * len(lanes):
        raise ValueError("duplicate or invalid device fields")
    fields = [_FORMAT, str(hz)]
    parsed = []
    for lane in lanes:
        _fields(lane, ("image", "tx", "rx"))
        image = _bytes(lane["image"], 256, "image")
        tx = _bytes(lane["tx"], BURST_CAPACITY, "tx")
        rx = lane["rx"]
        if rx not in ("raw", "reverse8"):
            raise ValueError("rx must be raw or reverse8")
        if parsed and len(tx) != len(parsed[0][1]):
            raise ValueError("paired lanes require equal TX lengths")
        validate(image, paired=len(lanes) == 2)
        parsed.append((image, tx, rx))
        fields.extend((lane["image"], lane["tx"], rx))
    if obj["crc32"] != _crc32("\n".join(fields) + "\n"):
        raise ValueError("device CRC32 mismatch")
    return _Bundle(hz, tuple(parsed))


class _Bundle:
    def __init__(self, hz, lanes):
        self.clock_hz = hz
        self.lane_count = len(lanes)
        self.rows = len(lanes[0][1])
        self._lanes = lanes
        self._ticket = None

    def stage(self, dev):
        """Replace firmware and stage payloads on an idle driver. Do not RUN."""
        # Starting a replacement invalidates both our old binding and the
        # previous bundle on this driver, even if the transfer fails.
        self._ticket = None
        dev._evbundle_ticket = None
        a = self._lanes[0]
        if len(self._lanes) == 1:
            dev.load(a[0])
            dev.load_burst(a[1])
        else:
            b = self._lanes[1]
            dev.load_pair(a[0], b[0])
            dev.load_burst(a[1], b[1])
        self._ticket = object()
        dev._evbundle_ticket = self._ticket

    def decode(self, rx_a, rx_b=None):
        """Apply each lane's RX convention, including committed fault prefixes."""
        def lane(i, raw):
            if not isinstance(raw, bytes) or len(raw) > self.rows:
                raise ValueError("invalid RX prefix")
            return bytes(map(reverse8, raw)) if self._lanes[i][2] == "reverse8" else raw

        if len(self._lanes) == 2:
            return lane(0, rx_a), lane(1, rx_b)
        if rx_b is not None:
            raise ValueError("single-lane result has no B")
        return lane(0, rx_a)

    def run(self, dev):
        """Launch the staged burst. Driver exceptions retain their raw RX bytes."""
        if self._ticket is None or getattr(dev, "_evbundle_ticket", None) is not self._ticket:
            raise DeviceError("stage this bundle on the selected device before RUN")
        result = dev.run_burst()
        if len(self._lanes) == 2:
            return self.decode(*result)
        return self.decode(result)
