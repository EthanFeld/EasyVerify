"""Run the unmodified driver against the two RTL modules via Icarus."""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import easyverify as ev

ROOT = Path(__file__).resolve().parents[1]
TB = r"""
module bus;
    reg clk=0, rst_n=0, peer=1;
    reg [3:0] ctl=1;
    reg [7:0] ui=0;
    wire [7:0] uo, data, oe;
    // Local data outputs feed back into P0 and P2. Also wire P0 to P3
    // with an idle pull-up for the UART loopback. Host controls P1.
    wire [3:0] pads={oe[0] ? data[0] : 1'b1, oe[2] & data[2], peer, oe[0] & data[0]};
    tt_um_easyverify dut(
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(ui), .uo_out(uo), .uio_in({ctl,pads}),
        .uio_out(data), .uio_oe(oe));
    integer cycles;
    always #5 clk = ~clk;
    initial begin
        repeat (3) @(negedge clk);
        rst_n=1;
        while ($fscanf(32'h80000000, "%d %d %d %d", ui, ctl, peer, cycles)==4) begin
            if (cycles==0) $finish;
            repeat(cycles) @(negedge clk);
            if (oe[7:4] !== 0) $fatal(1,"control bus contention");
            $display("%h",uo);
            $fflush();
        end
        $finish;
    end
endmodule
"""


class Bridge:
    data = 0
    ctrl = 1
    elapsed = 0
    peer = 1

    def __init__(self, proc):
        self.proc = proc

    def tick(self, clocks):
        self.proc.stdin.write(f"{self.data} {self.ctrl} {self.peer} {clocks}\n")
        self.proc.stdin.flush()
        self.bus = int(self.proc.stdout.readline().strip(), 16)
        self.elapsed += clocks

    def write(self, value):
        self.data = value

    def control(self, value):
        self.ctrl = value

    def read(self):
        return self.bus


def test(proc):
    bus = Bridge(proc)
    # The driver controls every exposed pin exchange. Use one virtual clock
    # per simulated microsecond to test the minimum settling window.
    ev.sleep_us = bus.tick
    ev.ticks_ms = lambda: bus.elapsed // 1000
    dev = ev.EasyVerify(bus.write, bus.read, bus.control)
    # Each data output connects back to its own pad. Drive for three clocks,
    # sample local P0 and rotate once, then repeat for all eight TX bits.
    loopback = b"".join(w.to_bytes(4, "little") for w in (0x00600002, 0x00692e00, 0xc0000000))
    a, b = bytes(range(64)), bytes(range(192, 256))
    dev.load(loopback)
    assert dev.run(0x5a) == 0x5a
    dev.load_burst(a)
    assert dev.run_burst() == a
    dev.load_burst(b[:1])
    assert dev.run_burst() == b[:1]
    dev.end_burst()
    assert dev.run(0xab) == 0xab
    dev.load_pair(loopback, loopback)
    dev.load_burst(a, b)
    dev.start_burst()
    dev.abort()
    assert dev.run_burst() == (a, b)
    assert dev.burst_results() == (a, b)
    dev.end_burst()
    assert dev.run_pair(0x31) == (0x31, 0x31)
    # A checks P1 before each row. Pull it low during row two, after
    # its one-clock WAIT succeeds. The third WAIT must time out.
    stuck = (0x5800000f).to_bytes(4, "little") + loopback
    dev.load_pair(stuck, loopback)
    dev.load_burst(a, b)
    dev.start_burst()
    bus.tick(40)
    bus.peer = 0
    bus.tick(2200)
    try:
        dev.burst_results()
    except ev.BurstFault as exc:
        assert exc.fault_a and not exc.fault_b
        assert exc.rx_a == a[:2] and exc.rx_b == b
    else:
        raise AssertionError("missed timeout")
    # Run shipped UART firmware with the normal 60 clocks per microsecond.
    dev.delay = 60
    images = ROOT / "protocols" / "images"
    dev.load_pair((images / "uart-tx-115200.bin").read_bytes(),
                  (images / "uart-rx-115200.bin").read_bytes())
    message = b"EasyVerify\x00\xff"
    dev.load_burst(message, bytes(len(message)))
    tx, rx = dev.run_burst()
    assert tx == bytes(len(message))
    assert bytes(map(ev.reverse8, rx)) == message
    print("PASS driver and RTL loopback, refill, reuse, abort, partial fault and paired UART")


def run(test_case):
    """Exercise a driver callback on the public pins of a fresh RTL instance."""
    with tempfile.TemporaryDirectory(dir=ROOT / "host") as tmp:
        path = Path(tmp)
        (path / "bus.v").write_text(TB)
        env = dict(os.environ, TEMP=tmp, TMP=tmp, TMPDIR=tmp)
        command = [shutil.which("iverilog"), "-g2012", "-s", "bus", "-o", "bus.vvp",
                   "../../src/ev_core.v", "../../src/tt_um_easyverify.v", "bus.v"]
        # Windows Icarus needs valid inherited pipes in a headless process.
        build = subprocess.run(command, cwd=path, env=env, input="", capture_output=True,
                               text=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if build.returncode:
            print(build.stdout, build.stderr)
            build.check_returncode()
        with subprocess.Popen([shutil.which("vvp"), "-n", "bus.vvp"], cwd=path, text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            try:
                test_case(proc)
            finally:
                proc.stdin.write("0 1 0 0\n")
                proc.stdin.close()
                proc.wait(timeout=5)
            if proc.returncode:
                raise subprocess.CalledProcessError(proc.returncode, proc.args)


if __name__ == "__main__":
    run(test)
