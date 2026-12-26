`timescale 1ns/1ps
`default_nettype none
module pll60(input wire clock_in,output wire clock_out,locked);
    assign clock_out=clock_in;
    assign locked=1;
endmodule

module tb_external;
    reg clk=0, key1=1, cable=0, host_oe=0;
    reg [1:0] host;
    wire [5:0] led_n;
    wire dp,dm,dm_pull;
    always #8.333 clk=~clk;
    // Shorten only the debounce period. Keep real link clocks and pins.
    tang_usb_external #(.KEY_BITS(6)) dut(clk,key1,dp,dm,dm_pull,led_n);
    assign {dm,dp}=host_oe ? host : 2'bzz;
    assign (weak0,weak1) dp=cable ? 1'b0 : 1'bz;
    assign (weak0,weak1) dm=cable ? 1'b0 : 1'bz;
    assign (pull0,pull1) dm=dm_pull;
    always @(negedge clk) if (host_oe && dut.oe) $fatal(1,"bus collision");
    integer count=0, replies=0, host_ps;
    task automatic exchange(input integer n,input [255:0] source,
                            input integer m,input [255:0] answer,
                            input [7:0] expected_state);
        integer i, latency;
        begin
            count=count+1;
            if ({dm,dp}!==2'b10) $fatal(1,"not idle");
            host_oe=1;
            for(i=0;i<n;i=i+1) begin
                host=source[i*2+:2];
                // Independent host time base in integer picoseconds.
                #(host_ps * 0.001);
            end
            host_oe=0;
            latency=0;
            while({dm,dp}===2'b10 && latency<400) begin
                @(negedge clk); latency=latency+1;
            end
            if (m==0) begin
                if(latency!=400) $fatal(1,"packet %0d unexpected reply",count);
            end else begin
                if(latency<40 || latency>260) $fatal(1,"packet %0d bad turnaround %0d",count,latency);
                replies=replies+1;
                repeat(20) @(negedge clk);
                for(i=0;i<m;i=i+1) begin
                    if ({dm,dp}!==answer[i*2+:2] || !dut.oe)
                        $fatal(1,"packet %0d reply cell %0d",count,i);
                    repeat(40) @(negedge clk);
                end
                if(dut.oe || {dm,dp}!==2'b10) $fatal(1,"did not release");
            end
            if({dut.configured,dut.address}!==expected_state)
                $fatal(1,"packet %0d wrong address/configuration",count);
            repeat(100) @(negedge clk);
        end
    endtask
    task automatic detached;
        if ({dm_pull,dm,dp}!==3'bzzz) $fatal(1,"detached pads driven");
    endtask
    initial begin
        if (!$value$plusargs("HOST_PS=%d",host_ps)) host_ps=666700;
        // Holding S1 at startup must never attach. A tap is also insufficient.
        repeat(3100) begin @(negedge clk); detached(); end
        key1=0; repeat(90) @(negedge clk);
        key1=1; repeat(12) @(negedge clk);
        key1=0; repeat(90) @(negedge clk); detached();
        cable=1; key1=1; repeat(120) @(negedge clk);
        if({dm_pull,dm,dp}!==3'b110 || led_n[1:0]!==0) $fatal(1,"no attach");
        // Accelerated reset, longer than device SE0 threshold.
        host=0; host_oe=1; repeat(720) @(negedge clk);
        if (led_n[2] || dut.oe || !dut.bus_reset) $fatal(1,"reset");
        host_oe=0; repeat(240) @(negedge clk);
        `include "vectors.vh"
        if (led_n!==6'b000000) $fatal(1,"missing milestones");
        key1=0; repeat(8) @(negedge clk); cable=0;
        repeat(700) begin @(negedge clk); detached(); end
        if(dut.address!==0 || dut.configured!==0) $fatal(1,"stale address");
        $display("PASS external pad model %0d packets, %0d replies, reset and detach",count,replies);
        $finish;
    end
endmodule
`default_nettype wire
