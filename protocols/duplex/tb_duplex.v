`timescale 1ns/1ps
`default_nettype none

// Exercise only the wrapper's public host and protocol connections.
// The two memories below belong to the uploading host, never the DUT.
module tb_duplex #(parameter A_WORDS = 9, B_WORDS = 10, CASES = 1);
    localparam BIT_TICKS = 521, TX_END = 11 * BIT_TICKS;
    localparam CLEAR = 2'd0, PUSH = 2'd1, RUN = 2'd2, ABORT = 2'd3;
    reg clk = 0, rst_n = 0, req = 0, status = 1, peer = 1;
    reg [1:0] cmd = CLEAR;
    reg [7:0] data = 0;
    wire [7:0] out, value, oe;
    // P1 and P2 stay low so sampling the wrong pin cannot see a good frame.
    wire [3:0] pads = {peer, 2'b00, oe[0] ? value[0] : 1'b1};
    tt_um_easyverify dut (
        .clk(clk), .rst_n(rst_n), .ena(1'b1), .ui_in(data), .uo_out(out),
        .uio_in({req,cmd,status,pads}), .uio_out(value), .uio_oe(oe)
    );
    always #(500.0 / 60) clk = !clk;
    initial begin
        repeat (200000) @(posedge clk);
        $fatal(1, "stalled handshake or transfer");
    end

    task tick;
        begin
            @(posedge clk); #1;
            if (oe[7:4] !== 4'd0) $fatal(1, "host contention");
        end
    endtask

    task request;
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

    task send;
        input [1:0] op;
        input [7:0] payload;
        begin
            request(op, payload);
            req = 0;
            while (out[2] !== 1'b0) tick;
        end
    endtask

    task upload;
        input [31:0] word;
        begin
            send(PUSH, word[7:0]);
            send(PUSH, word[15:8]);
            send(PUSH, word[23:16]);
            send(PUSH, word[31:24]);
        end
    endtask

    reg [31:0] a [0:A_WORDS-1], b [0:B_WORDS-1], cases [0:CASES-1];
    integer id;
    task transfer;
        input [7:0] tx;
        input [7:0] incoming;
        input [1:0] error_kind; // 0 normal, 1 low stop, 2 missing start
        input [13:0] start_at;
        integer t, slot, rx_end, finish_at;
        reg expected;
        begin
            peer = 1;
            request(RUN, tx);
            if (out !== 8'h94 || oe !== 0) $fatal(1, "bad launch");
            req = 0;
            // First execution edge is t=0. The two-flop path adds two
            // clocks from a stable pin at a sampling edge to the core.
            // B faults on the failed WAIT or halts one tick after success.
            rx_end = start_at + 2 + 9 * BIT_TICKS + BIT_TICKS/2;
            if (error_kind == 0) rx_end = rx_end + 1;
            if (error_kind == 2) rx_end = 65536;
            finish_at = TX_END > rx_end ? TX_END : rx_end;
            for (t = 0; t <= finish_at; t = t + 1) begin
                peer = 1;
                if (error_kind != 2 && t >= start_at) begin
                    slot = (t - start_at) / BIT_TICKS;
                    if (slot == 0) peer = 0;
                    else if (slot < 9) peer = incoming[slot-1];
                    else if (slot == 9 && error_kind == 1) peer = 0;
                end
                tick;
                // One bit of mark precedes the outbound 8N1 frame.
                slot = t / BIT_TICKS;
                expected = 1;
                if (slot == 1) expected = 0;
                else if (slot >= 2 && slot < 10) expected = tx[slot-2];
                if (oe !== 8'h01 || value[0] !== expected)
                    $fatal(1, "case %0d TX cycle %0d OE %h value %h", id, t, oe, value);
                if (out[7:3] !== {t < finish_at, t == finish_at,
                                  error_kind != 0 && t >= rx_end, 1'b1, 1'b0})
                    $fatal(1, "case %0d status %h at cycle %0d", id, out, t);
            end
            if (out[2:0] !== 0) $fatal(1, "request echo or loader phase stuck");
            peer = 1;
            status = 0;
            cmd = 0; #1;
            if (out !== 0) $fatal(1, "TX program unexpectedly sampled RX");
            cmd = 1; #1;
            if (^out === 1'bx) $fatal(1, "unknown RX byte");
            $display("PAIR %0d %02x %0d %0d", id, out, error_kind, finish_at + 1);
            status = 1;
        end
    endtask

    initial begin
        $readmemh("tx.hex", a);
        $readmemh("rx.hex", b);
        $readmemh("cases.hex", cases);
        repeat(4) tick;
        rst_n = 1;
        send(CLEAR, 0);
        for (id = 0; id < A_WORDS; id = id + 1) upload(a[id]);
        if (out !== 8'h10) $fatal(1, "A not ready");
        send(CLEAR, 8'ha5);
        if (out !== 0 || oe !== 0) $fatal(1, "B not awaiting program");
        for (id = 0; id < B_WORDS; id = id + 1) upload(b[id]);
        if (out !== 8'h10) $fatal(1, "B not ready");
        send(RUN, 8'h21);
        repeat (720) tick;
        if (out !== 8'h90 || oe !== 1 || value[0] !== 0) $fatal(1, "pre-abort");
        send(ABORT, 0);
        if (out !== 8'h10 || oe !== 0) $fatal(1, "abort lost images or retained drive");
        for (id = 0; id < CASES; id = id + 1)
            transfer(cases[id][31:24], cases[id][23:16], cases[id][15:14], cases[id][13:0]);
        send(CLEAR, 0);
        if (out !== 0 || oe !== 0) $fatal(1, "CLEAR did not reset pair");
        $display("PASS paired UART");
        $finish;
    end
endmodule
`default_nettype wire
