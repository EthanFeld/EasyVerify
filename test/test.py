"""Tiny Tapeout black-box tests for EasyVerify, usable with RTL and gate models."""

import cocotb
from cocotb.clock import Clock
from cocotb.triggers import FallingEdge


# Host commands and status fields (uo_out when uio_in[4] is high).
CLEAR, PUSH, RUN, ABORT = range(4)
BUSY, DONE, FAULT, READY, ERROR, ECHO = 0x80, 0x40, 0x20, 0x10, 0x08, 0x04
HALT = 0xC0000000

# The six words in results/images/spi.hex. No filesystem access during testing.
SPI = (0x11C00005, 0x01E00005, 0x09EC2E05, 0x01C00005, 0x11C00005, HALT)
# Drive open-drain P0 for one tick. Wait up to 12 ticks for P3 high.
WAIT = (0x00300000, 0x7800000B, HALT)


class Host:
    def __init__(self, dut):
        self.dut = dut
        self.op = CLEAR
        self.pins = 0
        self.request = False

    def drive(self, read_rx=False):
        self.dut.uio_in.value = (
            (int(self.request) << 7) | (self.op << 5)
            | (0 if read_rx else 0x10) | self.pins
        )

    async def tick(self):
        # All stimulus changes occur halfway between active edges. The status
        # mux, output flops and enables have half a period to settle.
        await FallingEdge(self.dut.clk)
        assert int(self.dut.uio_oe.value) & 0xF0 == 0, "host pins driven by DUT"
        return int(self.dut.uo_out.value)

    def expect_pins(self, oe, value=0):
        assert int(self.dut.uio_oe.value) == oe
        assert int(self.dut.uio_out.value) & oe == value

    async def handshake(self, high):
        self.request = high
        self.drive()
        # Two synchronizer stages, followed by the echo register.
        for cycle in range(3):
            status = await self.tick()
            expected = high if cycle == 2 else not high
            assert bool(status & ECHO) == expected, (high, cycle, status)
        return status

    async def begin(self, op, payload=0):
        self.op = op
        self.dut.ui_in.value = payload
        self.drive()
        assert not (await self.tick()) & ECHO
        return await self.handshake(True)

    async def send(self, op, payload=0):
        await self.begin(op, payload)
        return await self.handshake(False)

    async def load(self, words, clear_payload=0):
        assert await self.send(CLEAR, clear_payload) == 0
        self.expect_pins(0)
        for i, word in enumerate(words):
            for j, byte in enumerate(word.to_bytes(4, "little")):
                status = await self.send(PUSH, byte)
                expected = READY if i == len(words) - 1 and j == 3 else (j + 1) % 4
                assert status == expected, (i, j, status)
                self.expect_pins(0)


async def check_wait(host):
    await host.load(WAIT)
    assert await host.send(RUN) == BUSY | READY
    host.expect_pins(1)
    assert await host.send(ABORT) == READY
    host.expect_pins(0)

    # ABORT kept the image. Check every tick, including immediate release on
    # the twelfth failed comparison. Hold request high throughout the run.
    assert await host.begin(RUN) == BUSY | READY | ECHO
    for _ in range(12):  # STEP plus eleven misses
        assert await host.tick() == BUSY | READY | ECHO
        host.expect_pins(1)
    assert await host.tick() == DONE | FAULT | READY | ECHO
    host.expect_pins(0)
    assert await host.handshake(False) == DONE | FAULT | READY

    # Raise P3 after tick 10. Captured at 11, the core sees it at tick 13,
    # the final allowed comparison. TX[7]=1 releases open-drain P0.
    assert await host.begin(RUN, 0x80) == BUSY | READY | ECHO
    for tick in range(1, 14):
        assert await host.tick() == BUSY | READY | ECHO
        host.expect_pins(0)
        if tick == 10:
            host.pins = 8
            host.drive()
    assert await host.tick() == DONE | READY | ECHO
    assert await host.handshake(False) == DONE | READY
    host.pins = 0


async def check_spi(host, tx, reply):
    assert await host.begin(RUN, tx) == BUSY | READY | ECHO
    host.expect_pins(0)
    received = 0
    for tick in range(115):
        status = await host.tick()
        assert status == (DONE if tick == 114 else BUSY) | READY | ECHO
        # Mode 0, MSB first, six clocks per half-period. Model a peripheral
        # launching MISO on select and then on every falling SCLK edge.
        if 6 <= tick < 102:
            bit, phase = divmod(tick - 6, 12)
            mosi = (tx >> (7 - bit)) & 1
            host.expect_pins(7, (2 if phase >= 6 else 0) | mosi)
            if phase == 0:
                host.pins = ((reply >> (7 - bit)) & 1) << 3
                host.drive()
            if phase == 6:
                received = (received << 1) | (int(host.dut.uio_out.value) & 1)
        else:
            host.expect_pins(7, 0 if 102 <= tick < 108 else 4)
    assert received == tx
    assert await host.handshake(False) == DONE | READY
    host.drive(read_rx=True)
    assert await host.tick() == reply
    host.drive()
    assert await host.tick() == DONE | READY


async def check_pair(host):
    # Two different images sample local pin 1 on their first STEP. A drives
    # P0 high for four ticks, B drives P2 low for seven. HALT holds the pads.
    await host.load((0x04420003, HALT))
    await host.load((0x00420006, HALT), clear_payload=0xA5)
    for pins in (0b1000, 0b0010):
        host.pins = pins
        assert await host.begin(RUN) == BUSY | READY | ECHO
        host.expect_pins(0)
        for _ in range(7):
            assert await host.tick() == BUSY | READY | ECHO
            host.expect_pins(5, 1)
        assert await host.tick() == DONE | READY | ECHO
        host.expect_pins(5, 1)
        assert await host.handshake(False) == DONE | READY
        # With request held low UIO5 selects RX A or B without a command.
        for select, bit in ((0, 1), (1, 3)):
            host.op = select
            host.drive(read_rx=True)
            assert await host.tick() == (pins >> bit) & 1
        host.drive()
        assert await host.tick() == DONE | READY
    host.pins = 0


async def check_burst(host):
    # Reuse the preceding SPI image. The host makes no requests between
    # the first and the 64th transaction. The peer returns unrelated data.
    outgoing = [(37 * k + 0xA3) & 255 for k in range(64)]
    replies = [(109 * k + 0x5D) & 255 for k in range(64)]
    assert await host.send(CLEAR, 0xB0) == 0
    for tx in outgoing:
        assert await host.send(PUSH, tx) == READY
    assert await host.begin(RUN) == BUSY | READY | ECHO
    host.request = False
    host.drive()
    for frame, (tx, reply) in enumerate(zip(outgoing, replies)):
        for tick in range(115):
            status = await host.tick()
            expected = READY | (DONE if frame == 63 and tick == 114 else BUSY)
            if frame == 0 and tick < 2:
                expected |= ECHO
            assert status == expected, (frame, tick, status)
            if 6 <= tick < 102:
                bit, phase = divmod(tick - 6, 12)
                host.expect_pins(7, (2 if phase >= 6 else 0) | (tx >> (7-bit) & 1))
                if phase == 0:
                    host.pins = (reply >> (7-bit) & 1) << 3
                    host.drive()
            else:
                host.expect_pins(7, 0 if 102 <= tick < 108 else 4)

    # Read out of order to catch a shift register masquerading as storage.
    host.op = 0
    host.drive(read_rx=True)
    for address in [0x80] + [k * 17 % 64 for k in range(64)]:
        host.dut.ui_in.value = address
        await host.tick()
        await host.tick()
        assert await host.tick() == (64 if address == 0x80 else replies[address])
    assert await host.send(CLEAR, 0xB1) == READY
    host.expect_pins(0)


@cocotb.test()
async def test_easyverify(dut):
    host = Host(dut)
    dut.ena.value = 1
    dut.rst_n.value = 0
    dut.ui_in.value = 0
    host.drive()
    Clock(dut.clk, 16666, unit="ps").start(start_high=False)
    for _ in range(6):
        await FallingEdge(dut.clk)
    assert await host.tick() == 0
    host.expect_pins(0)
    dut.rst_n.value = 1
    assert await host.tick() == 0

    # A long strobe commits one byte. An incomplete image cannot launch.
    assert await host.begin(PUSH, 0x55) == ECHO | 1
    for _ in range(5):
        assert await host.tick() == ECHO | 1
    assert await host.handshake(False) == 1
    assert await host.send(RUN) == ERROR | 1
    host.expect_pins(0)

    await check_wait(host)
    await check_pair(host)
    await host.load(SPI)
    # Asymmetric response bytes also catch accidental bit reversal.
    await check_spi(host, 0x96, 0xA7)
    await check_spi(host, 0x55, 0x4A)
    await check_burst(host)
    dut.rst_n.value = 0
    assert await host.tick() == 0
    host.expect_pins(0)
