`timescale 1ps/1ps
`default_nettype none
module tb;
    reg clk=0,rst_n=0;
    wire [7:0] led, probe;
    experiment dut(.clk(clk),.rst_n(rst_n),.led(led),.probe(probe));
    always #8333 clk=~clk;
    integer completed=0,bad_request=0,bad_reply=0;
    initial begin
        repeat (12) @(negedge clk);
        rst_n=1;
        repeat(65000) begin
            @(negedge clk);
            if (^probe===1'bx || led[6]!==0 || probe[7]) $fatal(1,"board monitor failed");
            if (probe[4]) bad_request=bad_request+1;
            if (probe[5]) bad_reply=bad_reply+1;
            if (probe[6]) begin
                if (led[4:3]!==completed%3) $fatal(1,"wrong test order");
                completed=completed+1;
            end
            if (completed==9) begin
                @(negedge clk);
                if (led[6:0]!==7'b0100111 || bad_request!=120 || bad_reply!=120)
                    $fatal(1,"bad experiment totals");
                $display("PASS board controller, 3 clean exchanges, 6 rejected packets and recovery");
                $finish;
            end
        end
        $fatal(1,"board experiment stalled");
    end
endmodule
`default_nettype wire
