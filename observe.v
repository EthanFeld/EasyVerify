`timescale 1ps/1ps
`default_nettype none

// Monitor only the test fixture's pins, after outputs have settled and
// before its falling-edge stimulus change. No hierarchy inside the DUT.
module observe;
    tb_streams test();
    integer block_id=-1, elapsed=-1;
    reg [5:0] prior;
    wire [5:0] sample = {test.out[7],test.out[5],test.oe[2],test.peer,test.reply,test.led};
    always @(posedge test.clk) begin
        #4800;
        if (test.req && test.status && test.cmd==2 && test.out===8'h94 && elapsed<0) begin
            block_id=block_id+1;
            elapsed=0;
        end else if (elapsed>=0) begin
            if ((^sample)===1'bx || test.oe[0]!==1'b1)
                $fatal(1,"indeterminate pin or LED bus released mid-capture");
            if (elapsed==0 || sample!==prior)
                $display("EDGE %0d %0d %0d",block_id,elapsed,sample);
            prior=sample;
            elapsed=elapsed+1;
            if (elapsed==44400) begin
                $display("END %0d %0d",block_id,elapsed);
                elapsed=-1;
            end
        end
    end
endmodule
`default_nettype wire
