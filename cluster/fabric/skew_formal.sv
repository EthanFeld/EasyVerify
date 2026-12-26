`default_nettype none
// A history of outstanding arrivals, independent of the DUT's age counter.
// Every partial arrival starts an obligation. One full set clears them all.
module ev_skew_formal #(parameter LIMIT=3) (
    input wire clk, rst_n,
    input wire [2:0] seen,
    output wire timeout, ok
);
    ev_skew #(.N(3), .LIMIT(LIMIT)) dut (.*);
    if (LIMIT==0) begin : disabled
        assign ok = !timeout;
    end else begin : enabled
        reg [LIMIT-1:0] history;
        reg expired;
        always @(posedge clk) begin
            if (!rst_n) begin
                history <= 0;
                expired <= 0;
            end else if (&seen) begin
                history <= 0;
            end else begin
                history <= (history << 1) | (|seen);
                if (history[LIMIT-1]) expired <= 1;
            end
        end
        assign ok = timeout==expired;
    end
endmodule
`default_nettype wire
