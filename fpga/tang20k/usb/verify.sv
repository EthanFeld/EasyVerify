`timescale 1ns/1ps
`default_nettype none
module verify;
    reg clk=0, rst=0, start=0;
    always #8.333 clk=!clk;
    reg [6:0] index;
    wire [159:0] data;
    wire ready,busy,configured;
    wire [6:0] address,ordinal;
    usb_bench bench(clk,rst,start,index,data,ready,busy,configured,address,ordinal);
    integer k;
    initial begin
        index=0;
        repeat(10) @(negedge clk);
        rst=1; wait(ready);
        @(negedge clk) start=1;
        @(negedge clk) start=0;
        wait(busy); wait(!busy);
        for(k=0;k<=ordinal;k=k+1) begin
            @(negedge clk) index=k;
            @(negedge clk) $display("R %0d %040h",k,data);
        end
        $finish;
    end
    initial begin
        repeat (2300000) @(posedge clk);
        $fatal(1,"host timeout %d",ordinal);
    end
endmodule
`default_nettype wire
