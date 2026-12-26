`default_nettype none
// Model independent clocks on a shared timeline. A single reset edge per
// domain precedes arbitrary interleavings, including coincident edges.
module forest_formal (
    input wire [2:0] levels,
    input wire [3:0] votes,
    input wire [1:0] in_valid,
    input wire ready,
    output wire bad, wrapped
);
    reg [1:0] setup=0;
    always @($global_clock)
        if (setup!=3) setup <= setup+1'b1;
    wire rst_n = setup==3;
    wire [2:0] clocks = rst_n ? levels : {3{setup==1}};
    wire [1:0] in_ready, trip;
    wire [1:0] submitted, can_submit;
    wire unavailable, timeout, fault, valid, data;
    wire [1:0] tag;
    ev_forest #(.LOG_GROUPS(1),.SEQ(2),.EXTRA(2),.SKEW_LIMIT(0)) dut (
        .clocks(clocks[1:0]),.resets_n({2{rst_n}}),.in_valid(in_valid),
        .in_ready(in_ready),.trip(trip),.cause(),.votes(votes),
        .clk(clocks[2]),.rst_n(rst_n),.ready(ready),.valid(valid),
        .fault(fault),.unavailable(unavailable),.timeout(timeout),.data(data),.tag(tag),
        .submitted(submitted),.can_submit(can_submit));

    // Public handshakes only. Each stream can have one accepted row still
    // computing and one outstanding in its mailbox. Check a two-slot FIFO
    // using independent write pointers and a shared consume pointer.
    reg [1:0] consumed;
    wire [1:0] head, present, overflow, in_flight, late_ack;
    for (genvar g=0;g<2;g=g+1) begin : input_model
        reg [1:0] accepted, pending;
        always @(posedge clocks[g]) begin
            if (!rst_n) begin
                accepted <= 0;
                pending <= 0;
            end else if (in_valid[g] && in_ready[g]) begin
                pending[accepted[0]] <= |votes[2*g+:2];
                accepted <= accepted + 1'b1;
            end
        end
        wire [1:0] depth = accepted - consumed;
        assign overflow[g] = depth==3 || (depth==2 && in_ready[g]);
        assign present[g] = depth!=0;
        assign head[g] = pending[consumed[0]];

        // Two passive probes per island count the handoff into each
        // mailbox and check that acceptance can resume after consumption.
        reg offered;
        reg [1:0] ack_age;
        assign in_flight[g] = offered != consumed[0];
        always @(posedge clocks[g]) begin
            if (!rst_n) offered <= 0;
            else if (submitted[g]) offered <= !offered;
            if (!rst_n || can_submit[g] || in_flight[g]) ack_age <= 0;
            else if (ack_age<2) ack_age <= ack_age + 1'b1;
        end
        assign late_ack[g] = (ack_age==2 && !can_submit[g]) ||
                            (in_flight[g] && can_submit[g]);
    end

    reg held, old_data, stalled_once, took_three, took_wrap;
    reg [1:0] old_tag, delivery_age;
    always @(posedge clocks[2]) begin
        if (!rst_n || !(&in_flight) || valid) delivery_age <= 0;
        else if (delivery_age<3) delivery_age <= delivery_age + 1'b1;
        if (!rst_n) begin
            consumed <= 0;
            held <= 0;
            stalled_once <= 0;
            took_three <= 0;
            took_wrap <= 0;
        end else begin
            old_data <= data;
            old_tag <= tag;
            held <= valid && !ready;
            if (held && valid && ready) stalled_once <= 1;
            if (valid && ready) begin
                consumed <= consumed + 1'b1;
                if (tag==3) took_three <= 1;
                if (took_three && tag==0) took_wrap <= 1;
            end
        end
    end
    wire wrong = valid && (!(&present) || !(&in_flight) || tag!=consumed || data!=(&head));
    wire late = (delivery_age==3 && !valid) || (|late_ack);
    wire withdrawn = held && (!valid || tag!=old_tag || data!=old_data);
    assign bad = rst_n && ((|trip) || unavailable || timeout || fault ||
                           (|overflow) || wrong || withdrawn || late);
    assign wrapped = took_wrap && stalled_once;
endmodule
`default_nettype wire
