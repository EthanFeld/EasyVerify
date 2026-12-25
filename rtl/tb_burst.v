`timescale 1ps/1ps
`default_nettype none

// Public ports only. The host never reads the instruction or payload stores.
// RX and TX follow different permutations so an echo or crossed lane fails.
module tb_burst;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2, ABORT=3;
    localparam [7:0] ARM=8'hb0, LEAVE=8'hb1, PAIR=8'ha5, COUNT=8'h80;
    localparam [31:0] HALT=32'hc0000000;
    localparam integer DEPTH=64;
    reg clk=0, rst_n=0, ena=1, req=0, status=1;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    reg [3:0] peer=0;
    wire [7:0] out, value, oe;
    wire [3:0] pads=(value[3:0] & oe[3:0]) | (peer & ~oe[3:0]);
    tt_um_easyverify dut (
`ifdef USE_POWER_PINS
        .VPWR(1'b1), .VGND(1'b0),
`endif
        .clk(clk), .rst_n(rst_n), .ena(ena),
        .ui_in(data), .uo_out(out), .uio_in({req,cmd,status,pads}),
        .uio_out(value), .uio_oe(oe)
    );
    always #8333 clk = !clk;
    initial #1000000000 $fatal(1,"burst test timed out");

    task tick;
        begin
            @(negedge clk);
            if (oe[7:4] !== 0) $fatal(1,"host contention at %t",$time);
        end
    endtask
    task expect_out;
        input [7:0] expected;
        begin
            if (out !== expected)
                $fatal(1,"t=%t status=%b cmd=%h data=%h expected %h got %h",
                    $time,status,cmd,data,expected,out);
        end
    endtask
    task expect_pins;
        input [3:0] enable, driven;
        begin
            if (oe[3:0] !== enable || (value[3:0] & enable) !== (driven & enable))
                $fatal(1,"t=%t expected oe=%h data=%h got oe=%h data=%h",
                    $time,enable,driven,oe,value);
        end
    endtask
    task high;
        input [1:0] op;
        input [7:0] payload;
        begin
            status=1; cmd=op; data=payload; tick;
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
        begin high(op,payload); low; end
    endtask
    task read_byte;
        input lane;
        input [7:0] address, expected;
        begin
            if (req) $fatal(1,"read with request asserted");
            status=0; cmd={1'b0,lane}; data=address;
            repeat (3) tick;
            expect_out(expected);
            status=1; tick;
        end
    endtask
    task push_word;
        input [31:0] word;
        integer j;
        begin
            for (j=0;j<4;j=j+1) send(PUSH,word[j*8+:8]);
        end
    endtask
    task arm;
        begin
            send(CLEAR,ARM); expect_out(0); expect_pins(0,0);
            read_byte(0,COUNT,0);
            read_byte(0,0,0);
        end
    endtask
    task rejected;
        begin
            if (out[7] !== 0 || out[4:3] !== 2'b01)
                $fatal(1,"missing loader error at %t, %h",$time,out);
            send(PUSH,8'hf1);
            send(RUN,0);
            if (out[7] !== 0 || out[4:3] !== 2'b01)
                $fatal(1,"loader error lost at %t, %h",$time,out);
            expect_pins(0,0);
        end
    endtask

    function [7:0] tx;
        input lane;
        input integer k;
        tx=lane ? 197*k+8'hc5 : 83*k+8'h2d;
    endfunction
    function [7:0] reply;
        input lane, invert;
        input integer k;
        reply=(lane ? 43*k+8'h37 : 109*k+8'hde) ^ (invert ? 255 : 0);
    endfunction
    task append_byte;
        input paired;
        input integer k;
        begin
            send(PUSH,tx(0,k));
            if (paired) begin
                expect_out(1); // half pair, not runnable
                send(PUSH,tx(1,k));
            end
            expect_out(8'h10);
        end
    endtask
    task load_shifters;
        input paired;
        begin
            // STEP eight times, sample local P1, drive P0. A shifts LSB
            // first every two ticks and B shifts MSB first every three.
            send(CLEAR,0); expect_out(0);
            push_word({2'd0,4'd0,4'd1,2'd1,1'b1,3'd2,3'd0,4'd7,9'd1});
            push_word(HALT); expect_out(8'h10);
            if (paired) begin
                send(CLEAR,PAIR); expect_out(0);
                push_word({2'd0,4'd0,4'd1,2'd2,1'b1,3'd2,3'd0,4'd7,9'd2});
                push_word(HALT); expect_out(8'h10);
            end
            arm;
        end
    endtask

    // A HALT tick holds the previous output. The next tick must emit
    // bit zero of the next slot even when the other lane is mid-byte.
    function bit_on_wire;
        input lane, receive_bit, invert;
        input integer t,n;
        integer width,period,slot,bit_no;
        reg [7:0] byte_value;
        begin
            width=lane ? 3 : 2;
            period=8*width+1;
            slot=t/period;
            bit_no=(t%period)/width;
            if (slot>=n) begin slot=n-1; bit_no=7; end
            if (bit_no>7) bit_no=7;
            byte_value=receive_bit ? reply(lane,invert,slot) : tx(lane,slot);
            bit_on_wire=byte_value[receive_bit || lane ? 7-bit_no : bit_no];
        end
    endfunction
    task transfer;
        input paired,invert;
        input integer n;
        integer t,last,k;
        begin
            last=(paired ? 25 : 17)*n-1;
            peer={bit_on_wire(1,1,invert,0,n),1'b0,bit_on_wire(0,1,invert,0,n),1'b0};
            high(RUN,8'h73); // unrelated payload, hold request to check deduplication
            expect_out(8'h94); expect_pins(0,0);
            for (t=0;t<=last;t=t+1) begin
                // A pad change is observed by firmware two clocks later.
                peer[1]=bit_on_wire(0,1,invert,t+2,n);
                peer[3]=bit_on_wire(1,1,invert,t+2,n);
                tick;
                expect_pins(paired ? 5 : 1,
                    {1'b0,bit_on_wire(1,0,0,t,n),1'b0,bit_on_wire(0,0,0,t,n)});
                expect_out(t==last ? 8'h54 : 8'h94);
            end
            low; expect_out(8'h50);
            read_byte(0,COUNT,n);
            read_byte(1,8'hff,n);
            // Read backwards to disallow a sequential drain masquerading
            // as random access. Read the other lane at a different offset.
            for (k=0;k<n;k=k+1) begin
                read_byte(0,n-1-k,reply(0,invert,n-1-k));
                read_byte(1,k,reply(paired,invert,k));
            end
            if (n<DEPTH) begin
                read_byte(0,n,0);
                read_byte(1,DEPTH-1,0);
            end
            read_byte(0,8'h40,0);
            read_byte(1,8'h7f,0);
        end
    endtask
    task load_waiters;
        integer j;
        begin
            for (j=0;j<2;j=j+1) begin
                send(CLEAR,j==0 ? 0 : PAIR);
                // One sampled bit per byte exposes a stale RX shift register.
                push_word({2'd0,4'd1,4'd1,2'd0,1'b0,3'd2,3'd0,4'd0,9'd3});
                push_word(32'h58000002); // wait for local P1 high, three attempts
                push_word(HALT); expect_out(8'h10);
            end
            arm;
            for (j=0;j<5;j=j+1) append_byte(1,j);
        end
    endtask
    task isolate;
        input failed_lane;
        integer t;
        reg [3:0] survivor;
        begin
            survivor=failed_lane ? 1 : 4;
            peer=4'ha;
            high(RUN,0);
            expect_out(8'h94);
            for (t=0;t<30;t=t+1) begin
                // Two six-tick entries succeed. On the third, the failed
                // lane sees low at WAIT attempts 16, 17 and 18.
                if (t==12) peer=failed_lane ? 4'h2 : 4'h8;
                tick;
                expect_pins(t<18 ? 5 : survivor,5);
                expect_out(t<18 ? 8'h94 : (t==29 ? 8'h74 : 8'hb4));
            end
            low; expect_out(8'h70);
            read_byte(failed_lane,COUNT,8'h82);
            read_byte(!failed_lane,COUNT,5);
            for (t=0;t<5;t=t+1) begin
                read_byte(failed_lane,t,t<2 ? 1 : 0);
                read_byte(!failed_lane,t,1);
            end
        end
    endtask

    integer i;
    initial begin
        repeat (5) @(negedge clk);
        rst_n=1; tick; expect_out(0);
        send(CLEAR,ARM); rejected;
        send(CLEAR,0); send(PUSH,1); send(CLEAR,LEAVE); rejected;
        load_shifters(0); send(RUN,0); rejected; // no entries
        load_shifters(1); append_byte(1,0);
        send(PUSH,8'h19); expect_out(1); send(RUN,0); rejected;

        load_shifters(0);
        for (i=0;i<DEPTH;i=i+1) append_byte(0,i);
        transfer(0,0,DEPTH);
        arm; // replace all 64 entries with one
        append_byte(0,0); transfer(0,1,1);
        append_byte(0,1); expect_pins(0,0);
        read_byte(0,COUNT,0); read_byte(0,0,0);
        transfer(0,0,2);
        for (i=2;i<DEPTH;i=i+1) append_byte(0,i);
        send(PUSH,0); rejected;

        load_shifters(1);
        for (i=0;i<DEPTH;i=i+1) append_byte(1,i);
        transfer(1,0,DEPTH);
        send(RUN,0);
        repeat (64) tick;
        send(ABORT,0); expect_out(8'h10); expect_pins(0,0);
        read_byte(0,COUNT,0); read_byte(1,COUNT,0);
        read_byte(0,1,0); read_byte(1,DEPTH-1,0);
        transfer(1,1,DEPTH); // same TX batch, fresh RX
        send(PUSH,0); rejected;

        load_waiters;
        isolate(0);
        isolate(1); // first failure becomes the survivor, same batch
        send(CLEAR,LEAVE); expect_out(8'h10); expect_pins(0,0);
        peer=4'ha;
        high(RUN,8'hc7);
        repeat (6) tick;
        expect_out(8'h54); expect_pins(5,5); low;
        read_byte(0,COUNT,1); read_byte(1,COUNT,1); // ordinary live RX

        // A one-word image can retire a whole entry every clock.
        send(CLEAR,0); push_word(HALT); arm;
        for (i=0;i<DEPTH;i=i+1) append_byte(0,i);
        high(RUN,0);
        for (i=0;i<DEPTH;i=i+1) begin
            tick; expect_pins(0,0);
            expect_out(i==DEPTH-1 ? 8'h54 : 8'h94);
        end
        low;
        read_byte(0,COUNT,DEPTH); read_byte(0,DEPTH-1,0);
        send(RUN,0); rst_n=0; repeat (4) tick;
        rst_n=1; tick; expect_out(0); expect_pins(0,0);
        send(RUN,0); rejected;
        load_shifters(0); append_byte(0,0); send(RUN,0);
        ena=0; repeat (4) tick;
        ena=1; tick; expect_out(0); expect_pins(0,0);
        send(RUN,0); rejected;
        $display("PASS burst: %0d slots per lane, unequal cadence, indexed RX, abort, reuse, timeout isolation, malformed batches, reset",DEPTH);
        $finish;
    end
endmodule
`default_nettype wire
