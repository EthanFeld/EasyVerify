`default_nettype none
// One outstanding transfer. Hold the whole bundle from the sending edge
// until acknowledgement has crossed back. See elastic.md for timing/reset.
module ev_elastic #(parameter WIDTH=8, SEQ=8) (
    input wire src_clk, src_rst_n, src_valid,
    output wire src_ready,
    input wire [WIDTH-1:0] src_data,
    input wire [SEQ-1:0] src_seq,
    input wire dst_clk, dst_rst_n,
    output wire dst_valid,
    input wire dst_ready,
    output reg [WIDTH-1:0] dst_data,
    output reg [SEQ-1:0] dst_seq,
    output reg dst_fault
);
    reg req, ack, full;
    reg [WIDTH-1:0] held_data;
    reg [SEQ-1:0] held_seq, expected;
    (* ASYNC_REG="TRUE" *) reg req_meta, req_sync;
    (* ASYNC_REG="TRUE" *) reg ack_meta, ack_sync;
    assign src_ready = src_rst_n && req == ack_sync;
    assign dst_valid = dst_rst_n && full && !dst_fault;

    always @(posedge src_clk) begin
        if (!src_rst_n) begin
            req <= 0;
            ack_meta <= 0;
            ack_sync <= 0;
            held_data <= 0;
            held_seq <= 0;
        end else begin
            ack_meta <= ack;
            ack_sync <= ack_meta;
            if (src_valid && src_ready) begin
                held_data <= src_data;
                held_seq <= src_seq;
                req <= !req;
            end
        end
    end

    always @(posedge dst_clk) begin
        if (!dst_rst_n) begin
            req_meta <= 0;
            req_sync <= 0;
            ack <= 0;
            full <= 0;
            expected <= 0;
            dst_fault <= 0;
            dst_data <= 0;
            dst_seq <= 0;
        end else begin
            req_meta <= req;
            req_sync <= req_meta;
            if (dst_valid && dst_ready) begin
                full <= 0;
                ack <= req_sync;
                expected <= expected + 1'b1;
            end else if (!full && !dst_fault && req_sync != ack) begin
                if (held_seq != expected) begin
                    // No acknowledgement. Neither side may accept another
                    // transfer until the whole channel is reset together.
                    dst_fault <= 1;
                end else begin
                    dst_data <= held_data;
                    dst_seq <= held_seq;
                    full <= 1;
                end
            end
        end
    end
endmodule
`default_nettype wire
