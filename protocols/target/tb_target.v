`timescale 1ps/1ps
`default_nettype none

// Each endpoint has a distinct clock and host bus. The test never inspects
// internal DUT signals or preloads a memory through a hierarchical path.
module endpoint #(parameter FILE="", WORDS=1) (
    input wire clk, rst_n,
    input wire [3:0] pins,
    output wire [7:0] oe, value, result
);
    reg request=0, status=1;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    reg [31:0] words [0:WORDS-1];
    tt_um_easyverify dut (
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(data), .uo_out(result), .uio_in({request, cmd, status, pins}),
        .uio_out(value), .uio_oe(oe)
    );
    task check;
        input [7:0] expected;
        begin
            if (result !== expected)
                $fatal(1, "%m at %t expected %h got %h", $time, expected, result);
        end
    endtask
    task send;
        input [1:0] op;
        input [7:0] payload;
        begin
            @(negedge clk);
            status=1; cmd=op; data=payload;
            @(negedge clk); request=1;
            repeat (3) @(negedge clk);
            if (result[2] !== 1) $fatal(1, "%m missing echo");
            request=0;
            repeat (3) @(negedge clk);
            if (result[3:2] !== 0) $fatal(1, "%m loader error or stuck echo");
        end
    endtask
    task load;
        integer i, j;
        begin
            $readmemh(FILE, words);
            send(0, 0);
            check(0);
            for (i=0; i<WORDS; i=i+1)
                for (j=0; j<4; j=j+1)
                    send(1, words[i][8*j+:8]);
            check(8'h10);
        end
    endtask
    task read_rx;
        input [7:0] expected;
        begin
            status=0; @(negedge clk);
            check(expected);
            status=1; @(negedge clk);
            check(8'h50);
        end
    endtask
endmodule

module tb_target #(parameter C_WORDS=7, T_WORDS=18, HALF=15);
    reg cclk=0, tclk=0, rst_n=0;
    always #8333 cclk=!cclk;
    always #9000 tclk=!tclk;
    initial #10000000000 $fatal(1, "simulation timeout");

    wire [7:0] coe, cv, cout, toe, tv, tout;
    wire miso=toe[0] ? tv[0] : 1'b0;
    wire cs_n=coe[2] ? cv[2] : 1'b1;
    wire sclk=coe[1] ? cv[1] : 1'b0;
    wire mosi=coe[0] ? cv[0] : 1'b0;
    reg manual=0;
    reg [3:0] stimulus=4'h4;
    endpoint #("controller.hex", C_WORDS) controller (
        cclk, rst_n, {miso,cs_n,sclk,mosi}, coe, cv, cout);
    endpoint #("target.hex", T_WORDS) target (
        tclk, rst_n, manual ? stimulus : {mosi,cs_n,sclk,miso}, toe, tv, tout);
    always @(negedge tclk)
        if (rst_n && toe[7:1] !== 0) $fatal(1, "target drove an input");

    task exchange;
        input [7:0] outgoing, reply;
        integer t, bitno, phase;
        begin
            target.send(2, reply);
            target.check(8'h90);
            if (toe !== 0) $fatal(1, "target drove during idle");
            controller.send(2, outgoing);
            // Request has been low for three execution ticks. Check every
            // remaining half-period independently of each endpoint's RX.
            for (t=3; t<=19*HALF+1; t=t+1) begin
                if (coe !== 7) $fatal(1, "bad controller enables");
                if (t<=HALF || t>18*HALF) begin
                    if ({cs_n,sclk} !== 2'b10 || toe !== 0)
                        $fatal(1, "bus not idle at %d", t);
                end else if (t<=17*HALF) begin
                    bitno=7-(t-HALF-1)/(2*HALF);
                    phase=(t-HALF-1)%(2*HALF);
                    if (cs_n !== 0 || mosi !== outgoing[bitno] || sclk !== (phase>=HALF))
                        $fatal(1, "controller framing error at %d", t);
                    // One cycle before the rising edge through the full high phase.
                    if (phase>=HALF-1 && (toe !== 1 || miso !== reply[bitno]))
                        $fatal(1, "MISO drive error on bit %d at %d", bitno, t);
                end else if ({cs_n,sclk} !== 0) $fatal(1, "bad trailing clock");
                if (t<=19*HALF) @(negedge cclk);
            end
            controller.check(8'h50);
            target.check(8'h50);
            controller.read_rx(reply);
            target.read_rx(outgoing);
        end
    endtask

    task faulty_frame;
        input early_release;
        begin
            manual=1; stimulus=4'h4;
            target.send(2, 8'ha5);
            stimulus=0; // select with clock low
            repeat (10) @(negedge tclk);
            if (toe !== 1 || miso !== 1) $fatal(1, "first bit missing");
            // Either omit all clock edges or deselect on the first rising edge.
            if (early_release) begin
                stimulus=4'h6;
                repeat (8) @(negedge tclk); // /CS guard must fault before the watchdog
            end else begin
                repeat (240) @(negedge tclk);
                target.check(8'h90);
                repeat (20) @(negedge tclk);
            end
            target.check(8'h70);
            if (toe !== 0) $fatal(1, "fault did not release MISO");
            manual=0;
        end
    endtask

    integer i;
    initial begin
        repeat (6) @(negedge cclk);
        rst_n=1;
        controller.load;
        target.load;
        faulty_frame(0);
        faulty_frame(1);
        for (i=0; i<256; i=i+1)
            exchange(i, 73*i+41);
        $display("PASS SPI target %0d words, halfTicks=%0d, 256 exchanges, 2 faults and recovery", T_WORDS, HALF);
        $finish;
    end
endmodule

`default_nettype wire
