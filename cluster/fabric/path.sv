`default_nettype none
// One direction of a link. Route data, valid and row together through EXTRA
// stages. Mirror the two input flops and the core's decision edge for the
// validity check. Flush between batches, never between chained rows.
module ev_path #(parameter integer EXTRA=0) (
    input wire clk, active, drive, bit_in,
    input wire [6:0] row,
    output wire bit_out, sampled
);
    wire [8:0] arrived;
    if (EXTRA==0) begin
        assign arrived = {row,drive,bit_in};
    end else begin
        reg [8:0] stages [0:EXTRA-1];
        integer j;
        always @(posedge clk) begin
            stages[0] <= active ? {row,drive,bit_in} : 0;
            for (j=1;j<EXTRA;j=j+1)
                stages[j] <= active ? stages[j-1] : 0;
        end
        assign arrived = stages[EXTRA-1];
    end
    assign bit_out = arrived[1] && arrived[0];
    reg [7:0] meta, sync, observed;
    always @(posedge clk) begin
        meta <= active ? arrived[8:1] : 0;
        sync <= active ? meta : 0;
        observed <= active ? sync : 0;
    end
    assign sampled = active && observed == {row,1'b1};
endmodule
`default_nettype wire
