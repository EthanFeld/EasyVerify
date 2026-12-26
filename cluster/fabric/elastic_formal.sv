`default_nettype none
// Small-width reference model: the flags here describe the public
// handshakes directly. No hierarchical reads of internal DUT state.
module ev_elastic_formal #(parameter SEQ=2) (
    input wire src_clk, dst_clk, reset, send, take,
    input wire [1:0] data,
    input wire [SEQ-1:0] seq,
    output wire ok, delivered_twice, rejected
);
    wire ready, valid, fault;
    wire [1:0] result;
    wire [SEQ-1:0] tag;
    ev_elastic #(.WIDTH(2), .SEQ(SEQ)) link(
        .src_clk(src_clk), .src_rst_n(!reset),
        .src_valid(send), .src_ready(ready), .src_data(data), .src_seq(seq),
        .dst_clk(dst_clk), .dst_rst_n(!reset),
        .dst_valid(valid), .dst_ready(take), .dst_data(result),
        .dst_seq(tag), .dst_fault(fault)
    );

    reg sent, consumed, stalled, failed;
    reg [1:0] saved;
    reg [SEQ-1:0] token, count;
    reg [1:0] wait_src, wait_dst;
    wire pending = sent != consumed;
    always @(posedge src_clk) begin
        if (reset) begin
            sent <= 0;
            wait_src <= 0;
            token <= 0;
            saved <= 0;
        end else begin
            if (send && ready) begin
                sent <= !sent;
                token <= seq;
                saved <= data;
            end
            if (pending || ready) wait_src <= 0;
            else if (wait_src < 2) wait_src <= wait_src + 1'b1;
        end
    end

    always @(posedge dst_clk) begin
        if (reset) begin
            consumed <= 0;
            count <= 0;
            failed <= 0;
            stalled <= 0;
            wait_dst <= 0;
        end else begin
            if (valid && take) begin
                consumed <= !consumed;
                count <= count + 1'b1;
            end
            if (fault) failed <= 1;
            stalled <= valid && !take;
            if (!pending || valid || fault) wait_dst <= 0;
            else if (wait_dst < 3) wait_dst <= wait_dst + 1'b1;
        end
    end

    // Wait limits count rising edges *after* the send or consume edge.
    // The solver may stop either clock, change input data while busy,
    // toggle both clocks at once and exert arbitrary backpressure.
    assign ok = (!pending || !ready) &&
        (!valid || (pending && tag==count && token==tag && saved==result && !fault)) &&
        (!stalled || valid) &&
        (!failed || fault) &&
        (!fault || (pending && token!=count && !valid)) &&
        (wait_dst<3 || valid || fault) &&
        (wait_src<2 || ready);
    assign delivered_twice = count==2;
    assign rejected = fault;
endmodule
`default_nettype wire
