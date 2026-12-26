`default_nettype none
// Only public ports feed the history. Inputs can vary independently each
// cycle, including within a row and while the path is inactive.
module ev_path_formal #(parameter integer EXTRA=0) (
    input wire clk, active, drive, bit_in,
    input wire [6:0] row,
    output wire ok, delivered, adjacent, wrapped, interrupted
);
    wire bit_out, sampled;
    ev_path #(.EXTRA(EXTRA)) dut (.*);
    localparam D = EXTRA+3;
    reg [D-1:0] enables, drives, bits;
    reg [7*D-1:0] tags;
    reg [2:0] receiver;
    always @(posedge clk) begin
        enables <= {enables[D-2:0], active};
        drives <= {drives[D-2:0], drive};
        bits <= {bits[D-2:0], bit_in};
        tags <= {tags[7*D-8:0], row};
        // The wrapper's meta and synced registers, then the value
        // available at the core decision edge. Never flush this history.
        receiver <= {receiver[1:0], bit_out};
    end
    wire [6:0] origin = tags[7*D-1 -: 7];
    wire sent = enables[D-1] && drives[D-1];
    wire continuous = active && (&enables);
    wire expected = continuous && sent && row==origin;

    // An island can hold a row or advance by one. Also exercise a
    // hypothetical wrap from 127 to 0 with the same modulo arithmetic.
    wire [7*D+6:0] history = {tags,row};
    wire [D-1:0] same, ordered;
    for (genvar i=0; i<D; i=i+1) begin : pair
        wire [6:0] newer = history[7*i +: 7];
        wire [6:0] older = history[7*i+7 +: 7];
        assign same[i] = newer==older;
        assign ordered[i] = same[i] || newer==older+7'd1;
    end
    wire crossed = (&ordered) && !(&same);
    assign ok = (sampled==expected) &&
                (!sampled || (receiver[2]==bits[D-1] && !crossed));

    // SAT witnesses for successful delivery and three reasons to reject.
    assign delivered = sampled && receiver[2] && (&same);
    assign adjacent = sent && continuous && crossed && origin==62 && row==63 && !sampled;
    assign wrapped = sent && continuous && crossed && origin==127 && row==0 && !sampled;
    assign interrupted = sent && active && !(&enables) && (&same) && !sampled;
endmodule
`default_nettype wire
