`default_nettype none
// All leaf mailbox valid bits are synchronous to this sink clock.
module ev_skew #(parameter N=2, LIMIT=0) (
    input wire clk, rst_n,
    input wire [N-1:0] seen,
    output wire timeout
);
    if (N<1 || LIMIT<0) begin
        ev_invalid_skew_dimensions invalid_configuration();
    end else if (LIMIT==0) begin : disabled
        assign timeout = 1'b0;
    end else begin : enabled
        reg [$clog2(LIMIT+1)-1:0] age;
        reg late;
        always @(posedge clk) begin
            if (!rst_n) begin
                age <= 0;
                late <= 0;
            end else if (!late) begin
                // All present on the last allowed edge wins. While all
                // remain valid, downstream stalls cannot use up the limit.
                if (&seen) age <= 0;
                else if (age==LIMIT) late <= 1;
                else if ((|seen) || age!=0) age <= age + 1'b1;
            end
        end
        assign timeout = late;
    end
endmodule
`default_nettype wire
