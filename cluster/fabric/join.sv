`default_nettype none
// Two ev_elastic destination ports in the same clock domain. Each producer
// must present valid independently of ready and hold its word until taken.
module ev_join #(parameter WIDTH=8, SEQ=8) (
    input wire clk, rst_n, a_valid, b_valid, a_fault, b_fault,
    input wire [WIDTH-1:0] a_data, b_data,
    input wire [SEQ-1:0] a_seq, b_seq,
    output wire a_ready, b_ready,
    output wire valid,
    input wire ready,
    output wire [WIDTH-1:0] data,
    output wire [SEQ-1:0] tag,
    output wire fault
);
    reg halted;
    wire both = a_valid && b_valid;
    wire bad = a_fault || b_fault || (both && a_seq != b_seq);
    always @(posedge clk) begin
        if (!rst_n) halted <= 0;
        else if (bad) halted <= 1;
    end

    // Suppress the offending transaction even before the fault is latched.
    assign fault = halted || (rst_n && bad);
    assign valid = rst_n && both && !fault;
    assign data = a_data & b_data;
    assign tag = a_seq;
    assign a_ready = valid && ready;
    assign b_ready = valid && ready;
endmodule
`default_nettype wire
