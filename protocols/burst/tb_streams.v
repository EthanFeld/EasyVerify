`timescale 1ps/1ps
`default_nettype none

// One launch drives a 16-pixel SK6812RGBW strip while exchanging an
// independently paced block of 64 UART bytes. No access to DUT internals.
module tb_streams #(parameter A_WORDS=7, B_WORDS=11);
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2, ABORT=3;
    localparam CHANNELS=64, BIT_TIME=75, STRIP_CLOCKS=CHANNELS*8*BIT_TIME;
    localparam QUIET=6000, BAD_FRAME=13;
    reg clk=0, rst_n=0, req=0, status=1, peer=1;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    wire [7:0] out, value, oe;
    // External pull-down at DIN, idle-high bias on UART TX.
    wire led = oe[0] ? value[0] : 1'b0;
    wire reply = oe[2] ? value[2] : 1'b1;
    tt_um_easyverify dut (
`ifdef USE_POWER_PINS
        .VPWR(1'b1), .VGND(1'b0),
`endif
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(data), .uo_out(out), .uio_in({req,cmd,status,peer,reply,1'b0,led}),
        .uio_out(value), .uio_oe(oe)
    );
    always #8333 clk = !clk;
    initial begin
        repeat (130000) @(posedge clk);
        $fatal(1, "host or stream stalled");
    end
    task tick;
        begin
            @(negedge clk);
            if ((oe & 8'hfa) !== 0) $fatal(1, "unexpected output enable %h",oe);
        end
    endtask
    task request;
        input [1:0] op;
        input [7:0] byte_in;
        begin
            status=1; cmd=op; data=byte_in;
            tick;
            req=1;
            while (out[2] !== 1'b1) tick;
            req=0;
        end
    endtask
    task send;
        input [1:0] op;
        input [7:0] byte_in;
        begin
            request(op,byte_in);
            while (out[2] !== 1'b0) tick;
            if (out[3] !== 0) $fatal(1, "loader rejected %h %h",op,byte_in);
        end
    endtask
    task push_word;
        input [31:0] word;
        integer k;
        begin
            for (k=0;k<4;k=k+1) send(PUSH,word[8*k+:8]);
        end
    endtask
    task read_byte;
        input lane;
        input [7:0] address, expected;
        begin
            status=0; cmd={1'b0,lane}; data=address;
            repeat (4) tick;
            if (out !== expected)
                $fatal(1, "lane %d index %h got %h expected %h",lane,address,out,expected);
            status=1;
        end
    endtask

    function [7:0] reverse;
        input [7:0] x;
        integer j;
        begin
            for (j=0;j<8;j=j+1) reverse[j]=x[7-j];
        end
    endfunction
    function serial_bit;
        input [7:0] payload;
        input integer offset;
        begin
            serial_bit=1;
            if (offset>=0 && offset<60) serial_bit=0;
            if (offset>=60 && offset<540) serial_bit=payload[offset/60-1];
        end
    endfunction

    // All three payload sequences are permutations over a byte domain.
    // Each starts at a different value, with a different odd stride.
    reg [7:0] rgbw [0:63], answers [0:63], incoming [0:63];
    integer arrival [0:63];
    task run_block;
        input corrupt;
        integer t, k, frame, offset, width, fault_at, done_at;
        reg failed, expected_led, expected_tx;
        begin
            peer=1;
            repeat (QUIET) begin
                tick;
                if (led !== 0 || reply !== 1) $fatal(1, "no idle before transfer");
            end
            request(RUN,8'he7);
            if (out !== 8'h94 || oe !== 0) $fatal(1, "launch status %h",out);
            // Start is seen through the two-flop input path. On the next
            // edge the first STEP begins transmission. Sample the stop bit
            // at its midpoint, then HALT one clock later on success.
            frame=0;
            fault_at=arrival[BAD_FRAME]+9*60+30+2;
            done_at=corrupt ? STRIP_CLOCKS-1 : arrival[63]+9*60+30+2+1;
            for (t=0;t<STRIP_CLOCKS+QUIET;t=t+1) begin
                if (frame<63 && t==arrival[frame+1]) frame=frame+1;
                offset=t-arrival[frame];
                peer=serial_bit(incoming[frame],offset);
                if (corrupt && frame==BAD_FRAME && offset>=540 && offset<600) peer=0;
                failed=corrupt && t>=fault_at;
                expected_tx=failed || serial_bit(answers[frame],offset-3);
                expected_led=0;
                if (t<STRIP_CLOCKS) begin
                    width=rgbw[t/600][7-((t/BIT_TIME)%8)] ? 36 : 18;
                    expected_led=(t%BIT_TIME)<width;
                end
                tick;
                if (oe !== (failed ? 8'h01 : 8'h05) || led !== expected_led ||
                    reply !== expected_tx)
                    $fatal(1, "pins at %0d in case %d, OE %h LED %b UART %b",
                           t,corrupt,oe,led,reply);
                if (out[7:3] !== {t<done_at,t>=done_at,failed,1'b1,1'b0})
                    $fatal(1, "status at %0d in case %d was %h",t,corrupt,out);
            end
            if (out[2:0] !== 0) $fatal(1, "echo or phase stuck");
            read_byte(0,8'h80,64);
            read_byte(1,8'h80,corrupt ? (8'h80 | BAD_FRAME) : 64);
            for (k=0;k<64;k=k+1) begin
                read_byte(0,k,0);
                read_byte(1,k,(corrupt && k>=BAD_FRAME) ? 0 : reverse(incoming[k]));
            end
            $display("BLOCK corrupt=%0d done_clocks=%0d pixels=16 rx_bytes=%0d",
                     corrupt,done_at+1,corrupt ? BAD_FRAME : 64);
        end
    endtask

    reg [31:0] a [0:A_WORDS-1], b [0:B_WORDS-1];
    integer i;
    initial begin
        $readmemh("rgbw.hex",a);
        $readmemh("uart-exchange.hex",b);
        repeat (5) tick;
        rst_n=1;
        send(CLEAR,0);
        for (i=0;i<A_WORDS;i=i+1) push_word(a[i]);
        send(CLEAR,8'ha5);
        for (i=0;i<B_WORDS;i=i+1) push_word(b[i]);
        send(CLEAR,8'hb0);
        for (i=0;i<64;i=i+1) begin
            rgbw[i]=73*i+19;
            answers[i]=109*i+86;
            incoming[i]=149*i+37;
            if (i==0) arrival[i]=47;
            else arrival[i]=arrival[i-1]+600+(i*7+3)%11;
            send(PUSH,rgbw[i]);
            send(PUSH,answers[i]);
        end
        if (out !== 8'h10) $fatal(1, "batch not ready");
        run_block(0);
        // Reuse the same payload. A bad UART stop must not interrupt DIN.
        run_block(1);
        send(ABORT,0);
        if (out !== 8'h10 || oe !== 0) $fatal(1, "abort failed");
        $display("PASS 16 RGBW pixels with 64 UART exchanges and isolated stop fault");
        $finish;
    end
endmodule
`default_nettype wire
