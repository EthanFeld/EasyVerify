`default_nettype none
// Relax only the delay of the proven island. At most one accepted row is
// resident per island. It may wait arbitrarily before offering that row,
// but once offered it must remain valid until the mailbox accepts it.
module ev_contract #(parameter integer EXTRA=2, SEQ=2) (
    input wire accept_enabled, publish,
    input wire clk, rst_n, in_valid,
    output wire in_ready,
    input wire [1:0] votes,
    output wire out_valid,
    input wire out_ready,
    output reg results,
    output reg [SEQ-1:0] tag,
    output wire trip,
    output wire [3:0] cause
);
    if (EXTRA!=2 || SEQ!=2) begin
        ev_wrong_island_certificate invalid_parameters();
    end
    reg occupied, offered;
    assign in_ready = rst_n && !occupied && accept_enabled;
    assign out_valid = rst_n && occupied && (offered || publish);
    assign trip = 0;
    assign cause = 0;
    always @(posedge clk) begin
        if (!rst_n) begin
            occupied <= 0;
            offered <= 0;
            results <= 0;
            tag <= 0;
        end else if (in_valid && in_ready) begin
            results <= votes[0] | votes[1];
            occupied <= 1;
        end else if (out_valid && out_ready) begin
            occupied <= 0;
            offered <= 0;
            tag <= tag + 1'b1;
        end else if (out_valid) offered <= 1;
    end
endmodule

`ifndef CHECK_REFINEMENT
module ev_island #(parameter integer EXTRA=2, SEQ=2) (
    input wire clk, rst_n, in_valid,
    output wire in_ready,
    input wire [1:0] votes,
    output wire out_valid,
    input wire out_ready,
    output wire results,
    output wire [SEQ-1:0] tag,
    output wire trip,
    output wire [3:0] cause
);
    (* anyseq *) reg accept_enabled, publish;
    ev_contract #(.EXTRA(EXTRA),.SEQ(SEQ)) abstract_island (.*);
endmodule
`endif
`default_nettype wire
