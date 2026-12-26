`default_nettype none
module launch_tb #(parameter PERIOD=17, ROWS=1);
    localparam ARM_LIMIT=4, LENGTH=PERIOD*ROWS;
    reg clk, rst_n, start, violation;
    reg [2:0] ready, fault, echo_flip, running_flip, done_flip;
    wire request, busy, active, success, trip;
    wire [3:0] cause;
    wire [15:0] phase;
    wire [6:0] row;

    // Three good wrappers share one timing model. Fault injection below
    // changes individual status bits, independently of the model state.
    reg meta, synced, ack, run, finished;
    integer remaining;
    always @(posedge clk) begin
        if (!rst_n) begin
            meta <= 0;
            synced <= 0;
            ack <= 0;
            run <= 0;
            finished <= 0;
            remaining <= 0;
        end else begin
            meta <= request;
            synced <= meta;
            ack <= synced;
            if (synced && !ack) begin
                run <= 1;
                finished <= 0;
                remaining <= LENGTH;
            end else if (run) begin
                remaining <= remaining - 1;
                if (remaining == 1) begin
                    run <= 0;
                    finished <= 1;
                end
            end
        end
    end
    wire [2:0] echo = {3{ack}} ^ echo_flip;
    wire [2:0] running = {3{run}} ^ running_flip;
    wire [2:0] done = {3{finished}} ^ done_flip;
    ev_launch #(.N(3), .PERIOD(PERIOD), .ROWS(ROWS), .ARM_LIMIT(ARM_LIMIT)) dut (.*);

    task tick;
        begin #4 clk=1; #1 clk=0; end
    endtask
    task check(input logic valid, input string what);
        if (valid !== 1'b1) $fatal(1, "%s at %0t row=%d phase=%d cause=%d", what, $time, row, phase, cause);
    endtask
    task arm;
        begin
            ready=7; fault=0; violation=0;
            running_flip=0; done_flip=0; echo_flip=0;
            start=0; rst_n=0; tick();
            check(!trip && !success && !busy && !request && !active && !cause, "reset");
            rst_n=1; start=1; tick(); start=0;
            check(busy && !request && !active, "arm");
        end
    endtask
    task issue;
        begin
            tick();
            check(request && busy && !active, "request");
            repeat (3) begin
                tick();
                check(request && busy && !active, "request duration");
            end
        end
    endtask
    task launch;
        begin
            arm(); issue(); tick();
            check(active && !request && busy && !row && !phase, "first tick");
        end
    endtask
    task finish_run;
        integer i;
        begin
            for (i=0; i<LENGTH; i=i+1) begin
                check(busy && active && !request && !success && !trip &&
                      phase==i%PERIOD && row==i/PERIOD, "execution schedule");
                tick();
            end
            check(!busy && !active && !request && !trip && success && !cause, "completion");
        end
    endtask
    task reject(input [3:0] code);
        begin
            tick();
            check(trip && cause==code && !request && !busy && !active && !success, "reject");
            start=0; tick(); start=1; tick();
            check(trip && cause==code && !request && !busy && !active && !success, "sticky fault");
        end
    endtask

    initial begin
        clk=0;
        // Each blocker consumes one arm cycle. Ready on the limit wins.
        arm(); start=1;
        ready=3; tick(); ready=7;
        running_flip=1; tick(); running_flip=0;
        echo_flip=2; tick(); echo_flip=0;
        issue(); tick(); finish_run();
        repeat (6) begin
            tick(); check(!busy && !success && !request && !trip, "held start");
        end
        start=0; tick(); start=1; tick(); start=0;
        check(&done && busy, "replay with old done");
        issue(); tick(); finish_run();

        arm(); ready=6; repeat (ARM_LIMIT-1) tick(); reject(1);
        arm(); fault=4; reject(2);
        arm(); tick(); ready=5; reject(3);
        arm(); tick(); echo_flip=7; reject(4);
        arm(); issue(); echo_flip=1; reject(4);
        arm(); issue(); running_flip=1; reject(5);
        arm(); tick(); running_flip=4; reject(5);
        arm(); issue(); done_flip=4; reject(5);
        launch(); running_flip=1; reject(6);
        launch(); done_flip=2; reject(6);
        launch(); violation=1; reject(8);
        launch(); repeat (3) tick(); echo_flip=1; reject(4);
        launch(); repeat (LENGTH-1) tick(); done_flip=1; reject(7);
        launch(); repeat (LENGTH-1) tick(); running_flip=4; reject(7);
        launch(); repeat (LENGTH-1) tick(); fault=1; reject(2);
        launch(); repeat (LENGTH-1) tick(); violation=1; reject(8);
        $display("PASS launch %0d ticks x %0d rows, replay and 16 negative cases", PERIOD, ROWS);
        $finish;
    end
endmodule
`default_nettype wire
