`default_nettype none
// Exhibit explicit delay choices matching every reachable island trace.
// Unpublished data is deliberately unobserved by this interface. The
// consumer samples results only when out_valid is set.
module refinement (
    input wire clk, rst_n, in_valid,
    output wire in_ready,
    input wire [1:0] votes,
    output wire out_valid,
    input wire out_ready,
    output wire results,
    output wire [1:0] tag,
    output wire trip,
    output wire [3:0] cause,
    output wire match_contract
);
    ev_island #(.EXTRA(2),.SEQ(2)) real_island (.*);
    wire can_accept, offered, expected, failed;
    wire [1:0] expected_tag;
    wire [3:0] expected_cause;
    ev_contract #(.EXTRA(2),.SEQ(2)) abstraction (
        .clk(clk),.rst_n(rst_n),.in_valid(in_valid),.in_ready(can_accept),
        .votes(votes),.out_valid(offered),.out_ready(out_ready),
        .results(expected),.tag(expected_tag),.trip(failed),.cause(expected_cause),
        .accept_enabled(in_ready),.publish(out_valid));
    assign match_contract = in_ready==can_accept && out_valid==offered &&
        tag==expected_tag && trip==failed && cause==expected_cause &&
        (!out_valid || results==expected);
endmodule
`default_nettype wire
