`default_nettype none

// Tiny Tapeout pin envelope. Host payload and opcode are bundled data:
// keep them stable from before a request rises until its echo is observed.
module tt_um_easyverify (
    input  wire [7:0] ui_in,
    output wire [7:0] uo_out,
    input  wire [7:0] uio_in,
    output wire [7:0] uio_out,
    output wire [7:0] uio_oe,
    input  wire       ena,
    input  wire       clk,
    input  wire       rst_n
);
    localparam [1:0] CLEAR = 2'b00, PUSH = 2'b01,
                     RUN = 2'b10, ABORT = 2'b11;
    wire active = rst_n && ena;
    // In paired mode each machine has a private store and disjoint pads.
    // Normal mode retains the full four-pin contract on machine A.
    reg paired, uses_upper;
    wire [3:0] value_a, oe_a, value_b, oe_b;
    wire [7:0] rx_a, rx_b;
    wire running_a, done_a, fault_a, running_b, done_b, fault_b;
    wire [5:0] pc_a_unused, pc_b_unused;
    wire running = running_a || (paired && running_b);
    wire done = done_a && (!paired || done_b);
    wire fault = fault_a || (paired && fault_b);

    // Low four bits are protocol data, high bit is the host strobe.
    (* ASYNC_REG = "TRUE" *) reg [4:0] meta, synced;
    reg echo;
    always @(posedge clk) begin
        if (!active) begin
            meta <= 5'b0;
            synced <= 5'b0;
            echo <= 1'b0;
        end else begin
            meta <= {uio_in[7], uio_in[3:0]};
            synced <= meta;
            echo <= synced[4];
        end
    end

    reg [6:0] words;
    reg [1:0] phase;
    reg [23:0] staging;
    reg ends_in_halt, load_error;
    // Forward branches are allowed. An incomplete image must never jump
    // into stale or uninitialized program storage, including after CLEAR.
    reg [5:0] furthest;
    reg [2:0] span;
    wire ready = ends_in_halt && !load_error && (phase == 2'd0)
                 && (words > {1'b0, furthest});
    wire request = synced[4] && !echo;
    wire [1:0] cmd = uio_in[6:5];
    wire clear_image = request && cmd == CLEAR;
    wire abort_run = request && cmd == ABORT;
    wire push_byte = request && cmd == PUSH && !running && !load_error;
    wire launch = request && cmd == RUN && !running;
    wire write_word = push_byte && !words[6] && phase == 2'd3;
    wire [31:0] assembled = {ui_in, staging};
    wire [1:0] op = assembled[31:30];
    wire pair_request = ui_in == 8'ha5;
    wire can_pair = ready && !running && !paired && !uses_upper;
    wire upper_access = op == 2'd0 ?
        ((|assembled[25:24]) || (assembled[18:16] > 3'd2)) :
        ((op != 2'd3) && assembled[29]);
    wire repeats = |assembled[12:9];
    wire invalid_step = (assembled[18:16] > 3'd4) ||
        (assembled[15:13] > (repeats ? span : 3'd0));
    wire malformed = (paired && upper_access) || ((op == 2'd0) ? invalid_step :
                     (op == 2'd1) ? |assembled[26:16] :
                     (op == 2'd2) ? |assembled[26:6]  : |assembled[29:0]);

    // Bytes are sent low first. A new image must start with CLEAR.
    always @(posedge clk) begin
        if (!active || clear_image) begin
            words <= 7'd0;
            phase <= 2'd0;
            staging <= 24'd0;
            ends_in_halt <= 1'b0;
            load_error <= active && pair_request && !can_pair;
            paired <= active && pair_request && can_pair;
            uses_upper <= 1'b0;
            furthest <= 6'd0;
            span <= 3'd0;
        end else if (push_byte) begin
            if (words[6]) begin
                load_error <= 1'b1;
            end else begin
                phase <= phase + 2'd1;
                staging <= {ui_in, staging[23:8]};
                if (write_word) begin
                    words <= words + 7'd1;
                    ends_in_halt <= (op == 2'd3);
                    if (malformed) load_error <= 1'b1;
                    if (upper_access) uses_upper <= 1'b1;
                    if (op == 2'd2 && assembled[5:0] > furthest)
                        furthest <= assembled[5:0];
                    if (op[1] || (op == 2'd0 && repeats))
                        span <= 3'd0;
                    else if (span != 3'd7)
                        span <= span + 3'd1;
                end
            end
        end else if (launch && !ready) begin
            load_error <= 1'b1;
        end
    end

    wire keep = active && !clear_image && !abort_run;
    ev_core lane_a (
        .clk(clk), .rst_n(keep),
        .wr(write_word && !malformed && !paired), .wr_addr(words[5:0]), .wr_data(assembled),
        .start(launch && ready), .tx(ui_in), .pins(synced[3:0]),
        .value(value_a), .oe(oe_a), .rx(rx_a), .running(running_a),
        .done(done_a), .fault(fault_a), .pc(pc_a_unused)
    );
    ev_core lane_b (
        .clk(clk), .rst_n(keep && paired),
        .wr(write_word && !malformed && paired), .wr_addr(words[5:0]), .wr_data(assembled),
        .start(launch && ready && paired), .tx(ui_in), .pins({2'b00, synced[3:2]}),
        .value(value_b), .oe(oe_b), .rx(rx_b), .running(running_b),
        .done(done_b), .fault(fault_b), .pc(pc_b_unused)
    );

    wire [3:0] value = paired ? {value_b[1:0],value_a[1:0]} : value_a;
    wire [3:0] oe = paired ? {oe_b[1:0],oe_a[1:0]} : oe_a;
    wire [7:0] rx = paired && uio_in[5] ? rx_b : rx_a;
    wire _unused = &{1'b0, value_b[3:2], oe_b[3:2], pc_a_unused, pc_b_unused};
    assign uio_out = {4'b0, value};
    assign uio_oe = {4'b0, (active ? oe : 4'b0)};
    assign uo_out = uio_in[4] ? {running, done, fault, ready,
                                  load_error, echo, phase}
                              : rx;
endmodule

`default_nettype wire
