`timescale 1ns/1ps
`default_nettype none
module elastic_tb #(parameter SRC_HALF=3, DST_HALF=5);
    reg src_clk=0, dst_clk=0, rst_n=0;
    reg send=0, take=0, hold_stall=1;
    reg [7:0] payload;
    reg [3:0] token;
    wire ready, valid, fault;
    wire [7:0] result;
    wire [3:0] tag;
    integer sent, consumed, stalls, i;
    reg stalled;
    reg [15:0] random_bits;

    always #SRC_HALF src_clk=!src_clk;
    always #DST_HALF dst_clk=!dst_clk;
    ev_elastic #(.WIDTH(8), .SEQ(4)) dut (
        .src_clk(src_clk), .src_rst_n(rst_n), .src_valid(send),
        .src_ready(ready), .src_data(payload), .src_seq(token),
        .dst_clk(dst_clk), .dst_rst_n(rst_n), .dst_valid(valid),
        .dst_ready(take), .dst_data(result), .dst_seq(tag), .dst_fault(fault)
    );

    function automatic [7:0] word(input integer n);
        word = (n*193 + 117) ^ (n >> 4);
    endfunction
    always @(negedge dst_clk) begin
        if (!rst_n) begin
            random_bits<=16'h5a32;
            take<=0;
        end else begin
            random_bits<={random_bits[14:0],random_bits[15]^random_bits[14]^random_bits[12]^random_bits[3]};
            take<=!hold_stall && random_bits[2:1]==0;
        end
    end
    always @(posedge src_clk) begin
        if (!rst_n) sent<=0;
        else if (send && ready) begin
            if (sent!=consumed) $fatal(1,"accepted while full");
            sent<=sent+1;
        end
    end
    always @(posedge dst_clk) begin
        if (!rst_n) begin
            consumed<=0;
            stalls<=0;
            stalled<=0;
        end else begin
            if (stalled && valid!==1'b1) $fatal(1,"dropped a stalled output");
            stalled<=valid && !take;
            if (valid) begin
                if (fault!==0 || sent!==consumed+1 || result!==word(consumed) ||
                    tag!==consumed[3:0]) $fatal(1,"bad output at %d",consumed);
                if (take) consumed<=consumed+1;
                else stalls<=stalls+1;
            end
        end
    end

    task automatic reset_both;
        begin
            @(negedge src_clk);
            rst_n=0; send=0;
            repeat (3) @(negedge src_clk);
            repeat (3) @(negedge dst_clk);
            if (valid!==0 || ready!==0 || fault!==0) $fatal(1,"bad reset outputs");
            rst_n=1;
            @(negedge src_clk);
            if (valid!==0 || ready!==1 || fault!==0) $fatal(1,"did not clear fault");
        end
    endtask
    task automatic put(input integer n, input [3:0] seq);
        begin
            @(negedge src_clk);
            send=1; payload=word(n); token=seq;
            @(posedge src_clk);
            while (!ready) @(posedge src_clk);
            @(negedge src_clk);
            send=0; payload=~payload; token=~token;
        end
    endtask
    task automatic expect_reject(input integer count, input [3:0] wrong);
        begin
            put(count,wrong);
            repeat(5) @(negedge dst_clk);
            send=1; token=count[3:0]; payload=word(count);
            repeat(10) begin
                @(negedge src_clk);
                if (ready!==0) $fatal(1,"bad frame acknowledged");
                @(negedge dst_clk);
                if (fault!==1 || valid!==0 || consumed!=count)
                    $fatal(1,"bad sequence did not fail closed");
            end
            send=0;
        end
    endtask

    initial #2000000 $fatal(1,"mailbox timeout");
    initial begin
        reset_both;
        put(0,0);
        repeat(100) @(negedge dst_clk);
        if (ready!==0 || valid!==1 || consumed!==0 || stalls<96)
            $fatal(1,"long stall not exercised");
        hold_stall=0;
        for (i=1;i<257;i=i+1) put(i,i[3:0]);
        wait (consumed==257);
        wait (ready===1);
        if (fault!==0 || stalls<=100) $fatal(1,"transfers or stalls missing");
        expect_reject(257,0);  // duplicate the previous number at wrap
        reset_both;
        expect_reject(0,1);    // skip the first frame
        reset_both;
        for (i=0;i<5;i=i+1) put(i,i[3:0]);
        expect_reject(5,2);    // old, out of order
        reset_both;
        hold_stall=1;
        put(0,0);
        wait(valid===1);
        reset_both;            // discard one in-flight transfer together
        hold_stall=0;
        put(0,0);
        wait(consumed==1);
        wait(ready===1);
        if (fault!==0) $fatal(1,"failed to restart");
        $display("PASS elastic clocks %0d/%0d ns, 257 frames, 16 wraps, stalls, duplicate, gap, stale and coordinated restart",2*SRC_HALF,2*DST_HALF);
        $finish;
    end
endmodule
`default_nettype wire
