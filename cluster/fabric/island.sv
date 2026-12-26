`default_nettype none
`include "dimensions.vh"

// Local synchronous cluster. The host supplies ordered rows, one bit per
// leaf. The ROM loader owns the public chip interface and cannot be bypassed.
module ev_island #(parameter integer EXTRA=0, SEQ=8) (
    input wire clk, rst_n,
    input wire in_valid, output wire in_ready,
    input wire [(1<<`EV_DEPTH)-1:0] votes,
    output wire out_valid, input wire out_ready,
    output reg [`EV_ROWS-1:0] results,
    output reg [SEQ-1:0] tag,
    output wire trip, output wire [3:0] cause
);
    localparam integer DEPTH=`EV_DEPTH, ROWS=`EV_ROWS, LEAVES=1<<DEPTH, N=2*LEAVES-1;
    if (EXTRA < `EV_EXTRA_MIN || EXTRA > `EV_EXTRA_MAX) begin
        ev_link_delay_outside_verified_profile invalid_configuration();
    end
    `include "schedule.vh"
    localparam [3:0] LOAD=0, REFILL=1, ACCEPT=2, PUSH=3, GO=4,
                     EXEC=5, COUNT=6, READ=7, SEND=8;
    localparam [3:0] BAD_LOAD=9, BAD_COUNT=10, DISAGREE=11;
    reg [3:0] state, local_error;
    reg [2:0] cycle;
    reg [7:0] offset;
    reg [5:0] index;
    reg [LEAVES-1:0] held;
    wire [N:1] ready, echo, running, done, fault, mismatch, load_error, count_error;
    wire [N:LEAVES] disagree;
    wire [7:0] reply[1:N], value[1:N], oe[1:N];
    wire [3:0] pins[1:N], sampled[1:N];
    wire request, busy, active, success, launch_trip;
    wire [3:0] launch_cause;
    wire [15:0] phase;
    wire [6:0] row;
    wire violation = |mismatch;
    assign cause = launch_trip ? launch_cause : local_error;
    assign trip = |cause;
    assign in_ready = rst_n && !trip && state==ACCEPT;
    assign out_valid = rst_n && !trip && state==SEND;

    ev_launch #(.N(N),.PERIOD(PERIOD),.ROWS(ROWS)) control (
        .clk(clk),.rst_n(rst_n),.start(state==GO),.ready(ready),.echo(echo),
        .running(running),.done(done),.fault(fault),.violation(violation),
        .request(request),.busy(busy),.active(active),.phase(phase),.row(row),
        .success(success),.trip(launch_trip),.cause(launch_cause));

    wire loading = state==LOAD || state==REFILL || state==PUSH;
    wire readback = state==COUNT || state==READ;
    wire [1:0] cmd = state==GO || state==EXEC ? 2 : state==LOAD || state==PUSH ? 1 : 0;
    // Gate the interconnect immediately on a bad drive or missed read.
    // The controller latches the cause at the following edge.
    wire enable_links = active && !trip && !violation;

    for (genvar k=1; k<=N; k=k+1) begin : node
        localparam integer H = DEPTH-($clog2(k+1)-1);
        wire [31:0] word_data = image_word(H,offset[7:2]);
        wire selected = state!=LOAD || offset<image_size(H);
        wire strobe = loading && selected && cycle>=1 && cycle<=3;
        wire vote;
        if (k>=LEAVES) begin
            assign vote = held[k-LEAVES];
            assign disagree[k] = reply[k] != {7'd0,reply[LEAVES][0]};
        end else assign vote = 0;
        wire [7:0] payload = state==LOAD ? word_data[{offset[1:0],3'b000}+:8] :
                             state==REFILL ? 8'hb0 : state==PUSH ? {7'd0,vote} :
                             state==COUNT ? 8'h80 : {2'd0,index};
        tt_um_easyverify chip (
            .clk(clk),.ena(!trip),.rst_n(rst_n),.ui_in(payload),.uo_out(reply[k]),
            .uio_in({request || strobe,cmd,!readback,pins[k]}),
            .uio_out(value[k]),.uio_oe(oe[k]));
        assign running[k] = reply[k][7];
        assign done[k] = reply[k][6];
        assign fault[k] = reply[k][5] || reply[k][3];
        assign ready[k] = reply[k][4];
        assign echo[k] = reply[k][2];
        assign load_error[k] = fault[k] || echo[k] != (selected && cycle>=4);
        assign count_error[k] = reply[k]!=ROWS;
        assign mismatch[k] = (oe[k][3:0]!=expected_oe(H,phase)) ||
                             |(read_mask(H,phase) & ~sampled[k]);

        assign pins[k][3] = 0;
        assign sampled[k][3] = 0;
        if (k>=LEAVES) begin
            assign pins[k][2:1] = 0;
            assign sampled[k][2:1] = 0;
        end
        if (k==1) begin
            assign pins[k][0] = 0;
            assign sampled[k][0] = 0;
        end else begin : link
            localparam integer P=k/2, SIDE=1+k%2;
            ev_path #(.EXTRA(EXTRA)) up (
                .clk(clk),.active(active),.drive(enable_links && oe[k][0]),
                .bit_in(value[k][0]),.row(row),.bit_out(pins[P][SIDE]),
                .sampled(sampled[P][SIDE]));
            ev_path #(.EXTRA(EXTRA)) down (
                .clk(clk),.active(active),.drive(enable_links && oe[P][SIDE]),
                .bit_in(value[P][SIDE]),.row(row),.bit_out(pins[k][0]),
                .sampled(sampled[k][0]));
        end
    end

    // Seven clocks per host command. Hold payload for one setup tick,
    // three request ticks, then three echo-release ticks. The reset state
    // of the TT loader is empty. Reuse its verified image across batches.
    always @(posedge clk) begin
        if (!rst_n) begin
            state <= LOAD;
            cycle <= 0;
            offset <= 0;
            index <= 0;
            local_error <= 0;
            results <= 0;
            tag <= 0;
            held <= 0;
        end else if (!trip) begin
            if (loading && (|load_error)) local_error <= BAD_LOAD;
            else case (state)
                LOAD, REFILL, PUSH: begin
                    if (cycle!=6) cycle <= cycle + 1'b1;
                    else begin
                        cycle <= 0;
                        if (state==LOAD) begin
                            if (offset==BYTES-1) state <= REFILL;
                            else offset <= offset + 1'b1;
                        end else if (state==REFILL) begin
                            index <= 0;
                            state <= ACCEPT;
                        end else if (index==ROWS-1) state <= GO;
                        else begin
                            index <= index + 1'b1;
                            state <= ACCEPT;
                        end
                    end
                end
                ACCEPT: if (in_valid) begin
                    held <= votes;
                    state <= PUSH;
                end
                GO: state <= EXEC;
                EXEC: if (success) begin
                    state <= COUNT;
                    index <= 0;
                end
                COUNT, READ: begin
                    // Wait for both the registered address and registered RX.
                    if (cycle!=2) cycle <= cycle + 1'b1;
                    else begin
                        cycle <= 0;
                        if (state==COUNT) begin
                            if (|count_error) local_error <= BAD_COUNT;
                            else state <= READ;
                        end else if (|disagree) local_error <= DISAGREE;
                        else begin
                            results[index] <= reply[LEAVES][0];
                            if (index==ROWS-1) state <= SEND;
                            else index <= index + 1'b1;
                        end
                    end
                end
                SEND: if (out_ready) begin
                    tag <= tag + 1'b1;
                    state <= REFILL;
                end
                default: local_error <= BAD_LOAD;
            endcase
        end
    end
endmodule
`default_nettype wire
