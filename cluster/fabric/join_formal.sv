`default_nettype none
// One SAT step per rising edge. All inputs are free, including reset and
// consumer stalls. Only the stall-stability implication needs held inputs.
module ev_join_formal #(parameter WIDTH=8, SEQ=8) (
    input wire clk, rst_n, a_valid, b_valid, a_fault, b_fault, ready,
    input wire [WIDTH-1:0] a_data, b_data,
    input wire [SEQ-1:0] a_seq, b_seq,
    output wire ok, resumed, mismatch, sticky, took
);
    wire a_ready, b_ready, valid, fault;
    wire [WIDTH-1:0] data;
    wire [SEQ-1:0] tag;
    ev_join #(.WIDTH(WIDTH), .SEQ(SEQ)) dut (.*);

    // Use public observations to specify the fault recurrence. A reset
    // edge clears the previous fault regardless of either input's state.
    reg seen = 0;
    reg previous_fault, stalled;
    reg [WIDTH-1:0] saved_a, saved_b, saved_data;
    reg [SEQ-1:0] saved_tag;
    always @(posedge clk) begin
        seen <= 1;
        previous_fault <= rst_n && fault;
        stalled <= valid && !ready;
        saved_a <= a_data;
        saved_b <= b_data;
        saved_data <= data;
        saved_tag <= tag;
    end

    wire pair = a_valid && b_valid;
    wire clean = rst_n && !a_fault && !b_fault;
    wire matching = pair && a_seq == b_seq;
    wire error_now = rst_n && (!clean || (pair && !matching));
    wire held = seen && stalled && clean && matching &&
        a_seq == saved_tag && a_data == saved_a && b_data == saved_b;
    assign took = valid && ready;
    assign ok =
        (!seen || fault == (previous_fault || error_now)) &&
        (!error_now || fault) &&
        valid == (clean && matching && !fault) &&
        (!valid || (tag == a_seq && tag == b_seq && data == (a_data & b_data))) &&
        (a_valid && a_ready) == took && (b_valid && b_ready) == took &&
        a_ready == took && b_ready == took &&
        (!held || (valid && data == saved_data && tag == saved_tag));

    // Reachability targets for a single trace through backpressure, a
    // mismatch, a blocked clean pair, reset and a successful new transfer.
    assign resumed = held && took;
    assign mismatch = clean && pair && !matching && ready && fault;
    assign sticky = clean && matching && ready && fault;
endmodule
`default_nettype wire
