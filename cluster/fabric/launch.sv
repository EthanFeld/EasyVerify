`default_nettype none
// Local, common-clock TT wrappers. Keep RUN and status selected throughout
// busy. The wrapper samples request through two flops and registers echo.
module ev_launch #(parameter N=3, PERIOD=17, ROWS=1, ARM_LIMIT=16) (
    input wire clk, rst_n, start,
    input wire [N-1:0] ready, echo, running, done, fault,
    input wire violation,
    output wire request, busy, active,
    output wire [15:0] phase,
    output wire [6:0] row,
    output wire success, trip,
    output wire [3:0] cause
);
    if (N < 1 || PERIOD < 1 || PERIOD > 65536 || ROWS < 1 || ROWS > 64 || ARM_LIMIT < 1)
        initial $fatal(1, "Invalid ev_launch parameters");
    localparam [3:0] ARM_TIMEOUT=1, NODE_FAULT=2, LOST_READY=3,
        BAD_ECHO=4, BAD_START=5, EARLY_STOP=6, MISSED_HALT=7, CONTRACT=8;
    // The same counter measures the arming wait and then the row phase.
    localparam LIMIT = (ARM_LIMIT > PERIOD) ? ARM_LIMIT : PERIOD;
    localparam WIDTH = (LIMIT > 1) ? $clog2(LIMIT) : 1;
    reg [WIDTH-1:0] ticks;
    reg [6:0] index;
    reg prev_start, pending, req, executing, passed;
    reg [2:0] pipe;
    reg [3:0] reason, error;
    wire armed = (&ready) && !(|running) && !(|echo);
    wire end_row = ticks == PERIOD-1;
    wire last = end_row && index == ROWS-1;
    assign request = req;
    assign busy = pending;
    assign active = executing;
    assign phase = executing ? ticks : 0;
    assign row = index;
    assign success = passed;
    assign trip = |reason;
    assign cause = reason;

    // Compare the *whole* vector to the expected three-cycle echo on
    // both edges, including the return to zero during execution.
    always @* begin
        error = 0;
        if (|fault) error = NODE_FAULT;
        else if (executing && violation) error = CONTRACT;
        else if (req || executing) begin
            if (!(&ready)) error = LOST_READY;
            else if (echo != {N{pipe[2]}}) error = BAD_ECHO;
            else if (req) begin
                // A completed image may retain done until the RUN edge.
                if (running != {N{pipe[2]}} || (pipe[2] && (|done)))
                    error = BAD_START;
            end else if (last) begin
                if ((|running) || !(&done)) error = MISSED_HALT;
            end else if (!(&running) || (|done)) error = EARLY_STOP;
        end else if (!armed && ticks == ARM_LIMIT-1) error = ARM_TIMEOUT;
    end

    always @(posedge clk) begin
        if (!rst_n) begin
            prev_start <= 0;
            pending <= 0;
            req <= 0;
            executing <= 0;
            passed <= 0;
            pipe <= 0;
            ticks <= 0;
            index <= 0;
            reason <= 0;
        end else begin
            prev_start <= start;
            pipe <= {pipe[1:0], req};
            passed <= 0;
            if (!pending) begin
                if (!trip && start && !prev_start) begin
                    pending <= 1;
                    ticks <= 0;
                    index <= 0;
                end
            end else if (error != 0) begin
                reason <= error;
                pending <= 0;
                req <= 0;
                executing <= 0;
            end else if (executing) begin
                if (last) begin
                    passed <= 1;
                    executing <= 0;
                    pending <= 0;
                end else if (end_row) begin
                    ticks <= 0;
                    index <= index + 1'b1;
                end else ticks <= ticks + 1'b1;
            end else if (req) begin
                if (pipe[2]) begin
                    req <= 0;
                    executing <= 1;
                end
            end else if (armed) begin
                req <= 1;
                ticks <= 0;
            end else ticks <= ticks + 1'b1;
        end
    end
endmodule
`default_nettype wire
