`timescale 1ns/1ps
`default_nettype none

// Black-box checks through the Tiny Tapeout pins. No RAM initialization or
// hierarchical access to the sequencer. Compile this bench in -g2012 mode.
module tb_host;
    reg clk = 0, rst_n = 0, ena = 1;
    reg [7:0] data = 0;
    reg [3:0] pins = 0;
    reg req = 0, status = 1;
    reg [1:0] cmd = 0;
    wire [7:0] value, oe, out;
    tt_um_easyverify dut (
        .clk(clk), .rst_n(rst_n), .ena(ena),
        .ui_in(data), .uo_out(out), .uio_in({req, cmd, status, pins}),
        .uio_out(value), .uio_oe(oe)
    );
    always #5 clk = !clk;
    initial #200000 $fatal(1, "host bench timeout");

    task tick;
        begin
            @(posedge clk); #1;
            if (oe[7:4] !== 0) $fatal(1, "host contention");
        end
    endtask

    task high;
        input [1:0] op;
        input [7:0] payload;
        begin
            status = 1;
            cmd = op;
            data = payload;
            tick;
            req = 1;
            while (out[2] !== 1'b1) tick;
        end
    endtask

    task low;
        begin
            req = 0;
            while (out[2] !== 1'b0) tick;
        end
    endtask

    task send;
        input [1:0] op;
        input [7:0] payload;
        begin
            high(op, payload);
            low;
        end
    endtask

    task push;
        input [31:0] word;
        begin
            send(1, word[7:0]);
            send(1, word[15:8]);
            send(1, word[23:16]);
            send(1, word[31:24]);
        end
    endtask

    localparam [31:0] STOP_WORD = 32'hc0000000;
    integer i;
    initial begin
        repeat (3) tick;
        rst_n = 1;
        tick;
        if (out !== 0 || oe !== 0) $fatal(1, "reset");
        send(2, 0);
        if (out !== 8'h08) $fatal(1, "empty image accepted");
        send(0, 0);
        high(1, 8'h55);
        repeat (6) tick;
        low;
        if (out !== 8'h01) $fatal(1, "strobe must push once");
        send(2, 0);
        if (out !== 8'h09) $fatal(1, "partial image accepted");
        send(0, 0);

        // Four drives lasting 3 cycles each. Rotate TX right, sample pin 2.
        pins = 4'b0100;
        push({2'd0, 4'ha, 4'hf, 2'd1, 1'b1, 3'd3, 3'd0, 4'd3, 9'd2});
        if (out !== 0) $fatal(1, "unterminated image marked ready");
        push(STOP_WORD);
        if (out !== 8'h10) $fatal(1, "image not ready");
        high(2, 8'h05);
        if (out !== 8'h94 || oe !== 0) $fatal(1, "launch");
        for (i = 0; i < 12; i = i + 1) begin
            tick;
            if (value !== ((i / 3) % 2 ? 8'ha : 8'hb) || oe !== 8'hf ||
                out !== 8'h94) $fatal(1, "TX bit at cycle %0d", i);
        end
        repeat (4) tick;
        low;
        if (out !== 8'h50 || oe !== 8'hf || value !== 8'ha)
            $fatal(1, "HALT did not hold pins or request repeated");
        status = 0;
        #1;
        if (out !== 8'h0f) $fatal(1, "RX repeated or lost samples");
        status = 1;
        send(3, 0);
        if (out !== 8'h10 || oe !== 0) $fatal(1, "abort lost program");
        send(2, 8'hff);
        repeat (16) tick;
        if (value !== 8'hb || out !== 8'h50) $fatal(1, "rerun");

        // Open drain TX followed by WAIT on synchronized pin 3.
        send(0, 0);
        pins = 0;
        push({2'd0, 4'd1, 4'd0, 2'd3, 20'd0});
        push({2'd1, 2'd3, 1'b1, 11'd0, 16'd6});
        push(STOP_WORD);
        high(2, 0);
        tick;
        if (oe !== 1 || value !== 0) $fatal(1, "open drain zero");
        repeat (6) tick;
        if (out !== 8'h94) $fatal(1, "early timeout");
        tick;
        if (out !== 8'h74 || oe !== 0 || value !== 0)
            $fatal(1, "timeout must fault and release");
        low;
        high(2, 8'h80);
        tick;
        if (oe !== 0 || value !== 0) $fatal(1, "open drain one");
        pins = 8;
        repeat (3) tick;
        if (out !== 8'h94) $fatal(1, "input bypassed synchronizer");
        tick;
        if (out !== 8'h54) $fatal(1, "synchronized match");
        low;

        // A host can interrupt a live polling loop and reuse the image.
        send(0, 0);
        push({2'd2, 2'd3, 1'b1, 27'd0});
        push(STOP_WORD);
        send(2, 0);
        send(1, 8'hff);
        if (out !== 8'h90) $fatal(1, "write accepted during loop");
        send(3, 0);
        pins = 0;
        send(2, 0);
        if (out !== 8'h50) $fatal(1, "branch fallthrough");

        send(0, 0);
        repeat (64) push(STOP_WORD);
        if (out !== 8'h10) $fatal(1, "64th word not accepted");
        send(1, 0);
        if (out !== 8'h08) $fatal(1, "overflow");
        send(0, 0);
        push(32'h80000002);
        push(STOP_WORD);
        if (out !== 0) $fatal(1, "forward branch can reach stale storage");
        push(STOP_WORD);
        if (out !== 8'h10) $fatal(1, "resolved forward branch");
        send(0, 0);
        push(32'h8000003f);
        push(STOP_WORD);
        send(2, 0);
        if (out !== 8'h08 || oe !== 0) $fatal(1, "out of range branch launched");
        send(0, 0);
        push(32'hc0000001);
        if (out !== 8'h08) $fatal(1, "reserved HALT bits");
        send(0, 0);
        push(32'h00002200);
        if (out !== 8'h08) $fatal(1, "repeat before start");
        send(0, 0);
        push(32'h00000200);
        push(32'h00002200);
        if (out !== 8'h08) $fatal(1, "overlapping repeats");
        send(0, 0);
        push(32'h00050000);
        if (out !== 8'h08) $fatal(1, "invalid sample");
        send(0, 0);
        push(32'h40010000);
        if (out !== 8'h08) $fatal(1, "malformed WAIT");
        send(0, 0);
        push(32'h80000040);
        if (out !== 8'h08) $fatal(1, "malformed branch");
        send(0, 0);
        push(32'h04400003);
        push(STOP_WORD);
        send(2, 0);
        repeat (6) tick;
        if (oe !== 1 || value !== 1) $fatal(1, "recovery from invalid upload");
        ena = 0;
        tick;
        if (out !== 0 || oe !== 0) $fatal(1, "deselect");
        $display("PASS host: loader, handshake, TX/RX, repeat, WAIT, branch, abort, overflow, invalid images, recovery");
        $finish;
    end
endmodule

`default_nettype wire
