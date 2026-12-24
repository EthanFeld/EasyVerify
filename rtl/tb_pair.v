`timescale 1ps/1ps
`default_nettype none

// Exercise the unmodified external Tiny Tapeout interface. No memory preload,
// internal probes or model-specific timing constructs are required.
module tb_pair;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2, ABORT=3;
    localparam [31:0] HALT=32'hc0000000;
    localparam [7:0] TX=8'h96, RX_A=8'h53, RX_B=8'ha6;

    reg clk=0, rst_n=0, req=0, status=1;
    reg [7:0] data=0;
    reg [1:0] cmd=0;
    reg [3:0] pins=0;
    wire [7:0] value, oe, out;
    tt_um_easyverify dut (
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(data), .uo_out(out), .uio_in({req, cmd, status, pins}),
        .uio_out(value), .uio_oe(oe)
    );
    always #8333 clk = !clk;
    initial #100000000 $fatal(1, "paired test exceeded 100 us");

    task tick;
        begin
            @(negedge clk);
            if (oe[7:4] !== 0) $fatal(1, "host contention at %t", $time);
        end
    endtask

    task check_out;
        input [7:0] expected;
        begin
            if (out !== expected)
                $fatal(1, "uo at %t expected %h got %h", $time, expected, out);
        end
    endtask

    task check_pins;
        input [3:0] enables, driven;
        begin
            if (oe[3:0] !== enables || (value[3:0] & enables) !== driven)
                $fatal(1, "pins at %t expected oe=%h data=%h got oe=%h data=%h",
                       $time, enables, driven, oe, value);
        end
    endtask

    task high;
        input [1:0] op;
        input [7:0] payload;
        begin
            status=1; cmd=op; data=payload;
            tick;
            req=1;
            while (out[2] !== 1'b1) tick;
        end
    endtask

    task low;
        begin
            req=0;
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
            send(PUSH, word[7:0]);
            send(PUSH, word[15:8]);
            send(PUSH, word[23:16]);
            send(PUSH, word[31:24]);
        end
    endtask

    task start_image;
        input [7:0] payload;
        begin
            send(CLEAR, payload);
            check_out(0);
            check_pins(0, 0);
        end
    endtask

    task finish_image;
        begin
            push(HALT);
            check_out(8'h10);
        end
    endtask

    task check_rejected;
        begin
            if (out[4:3] !== 2'b01) $fatal(1, "illegal pair accepted at %t", $time);
            send(RUN, 0);
            if (out[7] !== 0 || out[4:3] !== 2'b01)
                $fatal(1, "loader error not sticky at %t", $time);
            check_pins(0, 0);
        end
    endtask

    // The same instruction is legal in a four-pin image, illegal in either
    // lane. Check A at the mode change, then B during its upload.
    task reject_upper;
        input [31:0] word;
        begin
            start_image(0);
            push(word);
            finish_image;
            send(CLEAR, 8'ha5);
            check_rejected;

            start_image(0);
            finish_image;
            start_image(8'ha5);
            push(word);
            check_rejected;
        end
    endtask

    task check_duplex;
        integer t;
        reg a, b;
        begin
            // A transmits LSB first every four clocks. B transmits MSB first
            // every five. Each samples local P1 at the start of its bit.
            start_image(0);
            push({2'd0,4'd0,4'd1,2'd1,1'b1,3'd2,3'd0,4'd7,9'd3});
            finish_image;
            send(RUN, 8'hff);
            repeat (34) tick;
            check_out(8'h50);
            check_pins(1, 1);
            start_image(8'ha5); // must also release A's retained output
            push({2'd0,4'd0,4'd1,2'd2,1'b1,3'd2,3'd0,4'd7,9'd4});
            finish_image;

            send(RUN, 8'hff);
            check_out(8'h90);
            check_pins(5, 5);
            send(ABORT, 0);
            check_out(8'h10);
            check_pins(0, 0);

            pins={RX_B[7], 1'b0, RX_A[7], 1'b0};
            high(RUN, TX);
            check_out(8'h94);
            check_pins(0, 0);
            for (t=0; t<=40; t=t+1) begin
                tick;
                // A halts at 32 and holds its final bit until B halts at 40.
                a = (t<32) ? TX[t/4] : TX[7];
                b = (t<40) ? TX[7-t/5] : TX[0];
                check_pins(5, {1'b0,b,1'b0,a});
                check_out(t==40 ? 8'h54 : 8'h94);
                // Launch each next reply after the previous sample, with
                // enough margin for both synchronizer stages.
                if (t<28 && t%4==0) pins[1]=RX_A[6-t/4];
                if (t<35 && t%5==0) pins[3]=RX_B[6-t/5];
            end
            low;
            check_out(8'h50);
            status=0;
            cmd=0; tick; check_out(RX_A);
            cmd=1; tick; check_out(RX_B);
            status=1; tick; check_out(8'h50);
        end
    endtask

    task load_worker;
        input waiting;
        begin
            if (waiting) begin
                push(32'h04400001); // P0 high for two ticks
                push(32'h58000005); // WAIT for local P1 high, six attempts
            end else begin
                push(32'h0440000b); // P0 high for twelve ticks
                push(32'h00400005); // then low for six more
            end
            finish_image;
        end
    endtask

    task check_isolation;
        input wait_on_b;
        integer t;
        reg [3:0] survivor;
        begin
            start_image(0);
            load_worker(!wait_on_b);
            start_image(8'ha5);
            load_worker(wait_on_b);
            survivor=wait_on_b ? 4'h1 : 4'h4;
            pins=wait_on_b ? 4'h2 : 4'h8; // only the other lane sees high
            high(RUN, 0);
            for (t=0; t<=18; t=t+1) begin
                tick;
                if (t<7) begin
                    check_out(8'h94);
                    check_pins(5, 5);
                end else begin
                    // One fault at tick 7. The other lane must still make
                    // its transition at 12 and finish on schedule at 18.
                    check_out(t==18 ? 8'h74 : 8'hb4);
                    check_pins(survivor, t<12 ? survivor : 4'd0);
                end
            end
            low;
            check_out(8'h70);
            pins=wait_on_b ? 4'h8 : 4'h2;
            high(RUN, 0);
            check_out(8'h94); // no stale fault
            for (t=0; t<=18; t=t+1) begin
                tick;
                check_out(t==18 ? 8'h54 : 8'h94);
                check_pins(5, t<12 ? 4'd5 : (4'd5 ^ survivor));
            end
            low;
            check_out(8'h50);
        end
    endtask

    initial begin
        repeat (4) @(negedge clk);
        rst_n=1; tick;
        check_out(0);
        send(CLEAR, 8'ha5); // no ready A
        check_rejected;
        reject_upper(32'h01000000); // drive P2
        reject_upper(32'h00040000); // sample P3
        reject_upper(32'h60000001); // wait on P2
        reject_upper(32'hb8000001); // branch on P3
        check_duplex;
        check_isolation(0);
        check_isolation(1);

        // A normal CLEAR must restore use of all four pins by one image.
        start_image(0);
        push({2'd0,4'ha,4'hf,22'd3});
        finish_image;
        send(RUN, 0);
        repeat (4) tick;
        check_out(8'h50);
        check_pins(4'hf, 4'ha);
        $display("PASS pair: invalid A/B, simultaneous TX/RX, abort, independent completion, isolated timeouts, recovery, four-pin mode");
        $finish;
    end
endmodule

`default_nettype wire
