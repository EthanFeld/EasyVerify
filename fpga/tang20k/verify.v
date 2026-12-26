`timescale 1ps/1ps
module pll60(input wire clock_in,output reg clock_out=0,output reg locked=0);
    always #8333 clock_out=!clock_out;
    initial begin repeat (5) @(posedge clock_in); locked=1; end
endmodule
module verify;
    reg clk=0,rx=1; wire tx; wire [5:0] pins;
    tang20 board(.clk27(clk),.uart_rx(rx),.uart_tx(tx),.led_n(pins));
    always #18518 clk=!clk;
    reg [7:0] packet[0:31]; reg [7:0] x;
    reg [31:0] previous=0;
    integer i,j;
    task exchange;
        input [7:0] token;
        integer a;
        begin
            fork
                begin
                    @(negedge board.clk); rx=0; repeat (521) @(negedge board.clk);
                    for (a=0;a<8;a=a+1) begin
                        rx=token[a]; repeat(521) @(negedge board.clk);
                    end
                    rx=1; repeat(521) @(negedge board.clk);
                end
                begin
                    x=0;
                    for(i=0;i<32;i=i+1) begin
                        @(negedge tx);
                        repeat (781) @(negedge board.clk);
                        for(j=0;j<8;j=j+1) begin
                            packet[i][j]=tx; repeat (521) @(negedge board.clk);
                        end
                        if(tx!==1) $fatal(1,"bad stop");
                        x=x^packet[i];
                        $write("%02x",packet[i]);
                    end
                    $display("");
                    if(x!==0 || {packet[3],packet[2],packet[1],packet[0]}!==32'h30325645 ||
                      packet[4]!==token || packet[5]!==8'haf || pins[4:0]!==5'b10000)
                      $fatal(1,"wrong status");
                    if (({packet[9],packet[8],packet[7],packet[6]}>previous)!==1'b1)
                      $fatal(1,"trial counter failed to advance");
                    previous={packet[9],packet[8],packet[7],packet[6]};
                    for(i=10;i<31;i=i+7) begin
                      if({packet[i+1],packet[i]}!==(i==10?2160:1400) ||
                         {packet[i+3],packet[i+2]}!==(i==17?0:1800) ||
                         {packet[i+5],packet[i+4]}!==(i==10?4225:i==17?3466:3342) ||
                          packet[i+6]!==(i==10?0:40)) $fatal(1,"wrong counters");
                      $display("interval %d",{packet[i+5],packet[i+4]});
                    end
                end
            join
        end
    endtask
    initial begin repeat (500000) @(posedge board.clk); $fatal(1,"timeout"); end
    initial begin
        repeat(35000) @(posedge board.clk);
        exchange(8'ha5);repeat(3000) @(posedge board.clk);exchange(8'h01);
        $display("PASS EV20"); $finish;
    end
endmodule
