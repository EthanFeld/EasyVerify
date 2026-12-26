`default_nettype none
`include "dimensions.vh"

// Each island consumes one row in its local domain. Each mailbox transfers
// ONE packed, committed batch into the common result clock domain. Pairwise
// joins AND the batches bitwise, rooted at index 1. Only a root handshake
// can consume a leaf mailbox. Local causes stay in their own clock domains.
module ev_forest #(parameter integer LOG_GROUPS=1, SEQ=8, EXTRA=0, SKEW_LIMIT=0) (
    input wire [(1<<LOG_GROUPS)-1:0] clocks, resets_n, in_valid,
    output wire [(1<<LOG_GROUPS)-1:0] in_ready, trip,
    output wire [4*(1<<LOG_GROUPS)-1:0] cause,
    input wire [(1<<(LOG_GROUPS+`EV_DEPTH))-1:0] votes,
    input wire clk, rst_n, ready,
    output wire valid, fault, unavailable, timeout,
    output wire [`EV_ROWS-1:0] data,
    output wire [SEQ-1:0] tag
);
    localparam integer GROUPS=1<<LOG_GROUPS, LEAVES=1<<`EV_DEPTH;
    if (LOG_GROUPS<0 || LOG_GROUPS+`EV_DEPTH>30 || LOG_GROUPS>28 || SEQ<1 || SKEW_LIMIT<0) begin
        ev_invalid_forest_dimensions invalid_configuration();
    end
    // A failed *next* batch must not withdraw a committed, stalled result.
    // Cross only the sticky bits, leaving detailed causes in local domains.
    (* ASYNC_REG="TRUE" *) reg [GROUPS-1:0] stop_meta, stop_sync;
    always @(posedge clk) begin
        stop_meta <= rst_n ? trip : 0;
        stop_sync <= rst_n ? stop_meta : 0;
    end
    assign unavailable = fault || (|stop_sync);
    wire [2*GROUPS-1:1] v, r, f;
    wire [`EV_ROWS-1:0] d[1:2*GROUPS-1];
    wire [SEQ-1:0] s[1:2*GROUPS-1];
    for (genvar g=0; g<GROUPS; g=g+1) begin : group
        localparam integer K=GROUPS+g;
        wire src_valid, src_ready;
        wire [`EV_ROWS-1:0] src_data;
        wire [SEQ-1:0] src_tag;
        ev_island #(.SEQ(SEQ),.EXTRA(EXTRA)) local_tree (
            .clk(clocks[g]),.rst_n(resets_n[g]),.in_valid(in_valid[g]),.in_ready(in_ready[g]),
            .votes(votes[g*LEAVES+:LEAVES]),.out_valid(src_valid),.out_ready(src_ready),
            .results(src_data),.tag(src_tag),.trip(trip[g]),.cause(cause[4*g+:4]));
        ev_elastic #(.WIDTH(`EV_ROWS),.SEQ(SEQ)) mailbox_link (
            .src_clk(clocks[g]),.src_rst_n(resets_n[g]),.src_valid(src_valid),
            .src_ready(src_ready),.src_data(src_data),.src_seq(src_tag),
            .dst_clk(clk),.dst_rst_n(rst_n),.dst_valid(v[K]),.dst_ready(r[K]),
            .dst_data(d[K]),.dst_seq(s[K]),.dst_fault(f[K]));
    end

    for (genvar k=1; k<GROUPS; k=k+1) begin : merge
        ev_join #(.WIDTH(`EV_ROWS),.SEQ(SEQ)) both (
            .clk(clk),.rst_n(rst_n),.a_valid(v[2*k]),.b_valid(v[2*k+1]),
            .a_fault(f[2*k]),.b_fault(f[2*k+1]),.a_data(d[2*k]),.b_data(d[2*k+1]),
            .a_seq(s[2*k]),.b_seq(s[2*k+1]),.a_ready(r[2*k]),.b_ready(r[2*k+1]),
            .valid(v[k]),.ready(r[k]),.data(d[k]),.tag(s[k]),.fault(f[k]));
    end
    ev_skew #(.N(GROUPS),.LIMIT(SKEW_LIMIT)) arrival (
        .clk(clk),.rst_n(rst_n),.seen(v[2*GROUPS-1:GROUPS]),.timeout(timeout));
    assign r[1] = ready && !timeout;
    assign valid = v[1] && !timeout;
    assign data = d[1];
    assign tag = s[1];
    assign fault = f[1] || timeout;
endmodule
`default_nettype wire
