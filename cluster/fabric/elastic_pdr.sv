`default_nettype none
// One global step can change either clock, both or neither. The startup
// prefix forces both clocks low, high and low under coordinated reset.
// All subsequent clock levels and handshake inputs are unconstrained.
module elastic_pdr #(parameter SEQ=2) (
    input wire a, b, send, take,
    input wire [1:0] data,
    input wire [SEQ-1:0] seq,
    output wire bad
);
    reg [1:0] setup=0;
    always @($global_clock)
        if (setup!=3) setup <= setup+1'b1;
    wire reset = setup!=3;
    wire src_clk = reset ? setup==1 : a;
    wire dst_clk = reset ? setup==1 : b;
    wire ok;
    ev_elastic_formal #(.SEQ(SEQ)) scoreboard (
        .src_clk(src_clk),.dst_clk(dst_clk),.reset(reset),
        .send(send),.take(take),.data(data),.seq(seq),.ok(ok),
        .delivered_twice(),.rejected());
    assign bad = !reset && !ok;
endmodule
`default_nettype wire
