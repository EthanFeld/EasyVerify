`timescale 1ns/1ps
`default_nettype none
// Replay the exact measurement order. Use only the network ports and
// compare directly with the raw, big-endian presentation of the packets.
module replay;
    reg clk=0, rst_n=0, start=0;
    reg [7:0] token=0;
    wire idle,done;
    wire [3:0] raw,owner;
    wire [7:0] sample,error;
    wire [1:0] flags;
    grant_network dut(.*);
    always #5 clk=!clk;
    reg [95:0] rx[0:256];
    integer i,elapsed;
    initial begin
        $readmemh("rx.hex",rx);
        repeat(5) @(negedge clk); rst_n=1;
        for (i=0;i<=256;i=i+1) begin
            while(idle!==1'b1) @(negedge clk);
            token=rx[i][63:56];
            start=1;
            @(negedge clk); start=0; elapsed=1;
            while(done!==1'b1) begin
                @(negedge clk); elapsed=elapsed+1;
            end
            if ({raw,owner,sample,6'd0,flags,elapsed[7:0],elapsed[15:8],error}!==rx[i][55:8])
                $fatal(1,"hardware mismatch index=%d token=%h owner=%h data=%h clocks=%d",
                    i,token,owner,sample,elapsed);
        end
        $display("PASS exact FPGA capture vs RTL network, ping and all 256 rows including latencies");
        $finish;
    end
    initial begin repeat(120000) @(negedge clk); $fatal(1,"timeout"); end
endmodule
`default_nettype wire
