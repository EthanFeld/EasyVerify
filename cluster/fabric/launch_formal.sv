`default_nettype none
// Independent fixed timeline for two nodes, two four-tick rows and three
// arm attempts. All status inputs and both control inputs are arbitrary.
module ev_launch_formal (
    input wire clk, rst_n, start, violation,
    input wire [1:0] ready, echo, running, done, fault,
    output wire ok, twice, rejected_final
);
    wire request, busy, active, success, trip;
    wire [3:0] cause;
    wire [15:0] phase;
    wire [6:0] row;
    ev_launch #(.N(2), .PERIOD(4), .ROWS(2), .ARM_LIMIT(3)) dut (.*);

    // 0 idle, 1..3 arming, 4..7 request, 8..15 execution.
    reg [3:0] slot, old_cause;
    reg prev_start, failed, completed, seen, bad_final;
    wire arming = slot>=1 && slot<=3;
    wire issuing = slot>=4 && slot<=7;
    wire executing = slot>=8;
    wire final_tick = slot==15;
    wire idle_ready = ready==3 && running==0 && echo==0;
    wire expected_echo = slot>=7 && slot<=10;
    wire expected_run = slot>=7 && !final_tick;
    wire bad = (slot!=0 && fault!=0) ||
        (slot==3 && !idle_ready) ||
        (slot>=4 && (ready!=3 || echo!={2{expected_echo}} ||
            running!={2{expected_run}})) ||
        (slot>=7 && done!={2{final_tick}}) ||
        (executing && violation);

    always @(posedge clk) begin
        if (!rst_n) begin
            slot <= 0;
            old_cause <= 0;
            prev_start <= 0;
            failed <= 0;
            completed <= 0;
            seen <= 0;
            bad_final <= 0;
        end else begin
            prev_start <= start;
            old_cause <= cause;
            completed <= final_tick && !bad;
            if (completed) seen <= 1;
            if (bad) begin
                slot <= 0;
                failed <= 1;
                if (final_tick && violation && done==3 && !running && !echo && !fault && ready==3)
                    bad_final <= 1;
            end else if (slot==0) begin
                if (start && !prev_start && !failed) slot <= 1;
            end else if (arming && idle_ready) slot <= 4;
            else slot <= slot + 1'b1;
        end
    end

    assign ok = busy==(slot!=0) && request==issuing && active==executing &&
        (!executing || (row==slot[2] && phase==slot[1:0])) &&
        success==completed && trip==failed && (cause!=0)==failed &&
        (old_cause==0 || cause==old_cause);
    assign twice = seen && completed && success;
    assign rejected_final = bad_final && trip && cause==8 && !success;
endmodule
`default_nettype wire
