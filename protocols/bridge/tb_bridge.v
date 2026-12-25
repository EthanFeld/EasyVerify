`timescale 1ps/1ps
`default_nettype none

module tb_bridge #(parameter WORDS=43);
    reg clk=0, rst_n=0, req=0, status=1, ra=1, rb=1;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    wire [7:0] out, value, oe;
    wire ta = oe[0] ? value[0] : 1'b1;
    wire tb = oe[2] ? value[2] : 1'b1;
    tt_um_easyverify dut (
`ifdef USE_POWER_PINS
        .VPWR(1'b1), .VGND(1'b0),
`endif
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(data), .uo_out(out), .uio_in({req,cmd,status,rb,tb,ra,ta}),
        .uio_out(value), .uio_oe(oe)
    );
    always #8333 clk=!clk;
    initial begin
        repeat (600000) @(posedge clk);
        $fatal(1, "simulation timeout");
    end
    task tick;
        begin
            @(negedge clk);
            if ((oe & 8'hfa) !== 0) $fatal(1, "unexpected OE %h",oe);
        end
    endtask
    task send;
        input [1:0] op;
        input [7:0] b;
        begin
            status=1; cmd=op; data=b;
            tick;
            req=1;
            while (out[2] !== 1'b1) tick;
            req=0;
            if (op!=2) while (out[2] !== 1'b0) tick;
            if (out[3] !== 0) $fatal(1, "loader rejected %h %h", op, b);
        end
    endtask
    task readback;
        input lane;
        input [7:0] address, expected;
        begin
            status=0; cmd={1'b0,lane}; data=address;
            repeat (4) tick;
            if (out !== expected)
                $fatal(1, "RX lane %d slot %h got %h expected %h", lane,address,out,expected);
            status=1;
        end
    endtask
    function [7:0] reverse;
        input [7:0] x;
        integer j;
        begin
            for (j=0; j<8; j=j+1) reverse[j]=x[7-j];
        end
    endfunction
    function serial;
        input [7:0] payload;
        input integer offset;
        begin
            serial=1;
            if (offset>=0 && offset<60) serial=0;
            if (offset>=60 && offset<540) serial=payload[offset/60-1];
        end
    endfunction

    // Same row masks on every launch. Peer data and start times are chosen
    // after loading. One direction is continuous, the other has variable gaps.
    reg [31:0] images [0:4*WORDS-1];
    reg [7:0] ma [0:63], mb [0:63];
    task load_pair;
        input dynamic_masks;
        integer i,j,k;
        begin
            send(0,0);
            for (i=0; i<2*WORDS; i=i+1) begin
                if (i==WORDS) send(0,8'ha5);
                k=i+dynamic_masks*2*WORDS;
                for (j=0; j<4; j=j+1) send(1,images[k][8*j+:8]);
            end
            send(0,8'hb0);
            for (i=0; i<64; i=i+1) begin
                ma[i]=37*i+11;
                mb[i]=107*i+18;
                send(1,ma[i]); send(1,mb[i]);
            end
            if (out !== 8'h10) $fatal(1, "loader not ready");
        end
    endtask

    reg [7:0] a [0:63], b [0:63];
    integer start_b [0:63];
    reg [31:0] rng=32'hb35d9147;
    localparam BAD=13, FIRST=47;
    task stream;
        input dynamic_masks;
        input integer batch;
        input corrupt;
        integer t,k,ia,ib,da,db,done_at;
        reg [7:0] expected_a,expected_b;
        reg failed;
        begin
            ra=1; rb=1;
            send(2,8'h99);
            if (out !== 8'h94 || oe !== 0) $fatal(1, "launch status %h",out);
            for (k=0; k<64; k=k+1) begin
                // Odd multipliers permute every possible byte over four launches.
                a[k]=211*(64*batch+k)+39;
                b[k]=53*(64*batch+k)+21;
                rng=rng*1664525+1013904223;
                if (k==0) start_b[k]=80;
                else start_b[k]=start_b[k-1]+600+(rng[31:24]%67);
            end
            done_at=start_b[63]+574;
            ia=0; ib=0;
            for (t=0; t<=done_at+65; t=t+1) begin
                if (ia<63 && t==FIRST+600*(ia+1)) ia=ia+1;
                if (ib<63 && t==start_b[ib+1]) ib=ib+1;
                da=t-(FIRST+600*ia);
                db=t-start_b[ib];
                ra=serial(a[ia],da);
                rb=serial(b[ib],db);
                if (corrupt && ia==BAD && da>=540 && da<600) ra=0;
                failed=corrupt && t>=FIRST+600*BAD+572;
                expected_a=dynamic_masks ? (a[ia]&ma[ia]) : (a[ia]^8'h20);
                expected_b=dynamic_masks ? (b[ib]|mb[ib]) : b[ib];
                tick;
                if (oe !== (failed ? 8'h04 : 8'h05) ||
                    ta !== (failed || serial(expected_a,da-33)) ||
                    tb !== serial(expected_b,db-33))
                    $fatal(1, "wire mismatch %d %d at %d TX %b/%b OE %h",dynamic_masks,batch,t,ta,tb,oe);
                if (out[7:3] !== {t<done_at,t>=done_at,failed,1'b1,1'b0})
                    $fatal(1, "status mismatch at %d got %h", t,out);
            end
            readback(0,8'h80,corrupt ? (8'h80|BAD) : 64);
            readback(1,8'h80,64);
            for (k=0; k<64; k=k+1) begin
                readback(0,k,corrupt && k>=BAD ? 0 : reverse(a[k]));
                readback(1,k,reverse(b[k]));
            end
        end
    endtask

    task missing_and_short;
        integer t;
        begin
            ra=1; rb=1;
            send(2,0);
            for (t=0; t<=65540; t=t+1) begin
                ra=(t<47 || t>=57); // a ten-clock false start
                tick;
                if (ta !== 1 || tb !== 1 ||
                    oe !== (t<79 ? 8'h05 : t<65537 ? 8'h04 : 0) ||
                    out[7:3] !== {t<65537,t>=65537,t>=79,1'b1,1'b0})
                    $fatal(1, "unexpected timeout behavior at %d, OE %h status %h",t,oe,out);
            end
            readback(0,8'h80,8'h80); readback(1,8'h80,8'h80);
            readback(0,0,0); readback(1,0,0);
        end
    endtask

    integer i;
    initial begin
        $readmemh("images.hex",images);
        repeat (5) tick;
        rst_n=1;
        load_pair(0);
        for (i=0; i<4; i=i+1) stream(0,i,0);
        $display("PASS XOR 20 hex + echo, all 256 input bytes per lane");
        load_pair(1);
        stream(1,0,1);
        missing_and_short;
        for (i=0; i<4; i=i+1) stream(1,i,0);
        $display("PASS AND + OR, all 256 input bytes per lane, low stop, false start, missing start and recovery");
        $finish;
    end
endmodule
`default_nettype wire
