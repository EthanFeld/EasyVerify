`timescale 1ns/1ps
`default_nettype none
`include "dimensions.vh"
module forest_tb #(parameter integer LOG_GROUPS=1, SEQ=2, EXTRA=0, BATCHES=4, PERIOD=33, LIMIT=0);
    localparam integer G=1<<LOG_GROUPS, L=1<<`EV_DEPTH, R=`EV_ROWS;
    reg [G*L-1:0] inputs[0:BATCHES*R-1];
    reg [R-1:0] expected[0:BATCHES-1];
    reg rst_n=0, clk=0, ready=0;
    wire [G-1:0] clocks, in_ready, trip, stalled;
    reg [G-1:0] in_valid=0;
    reg [G*L-1:0] votes=0;
    wire [4*G-1:0] cause;
    wire valid, fault, unavailable, timeout;
    wire [R-1:0] data;
    wire [SEQ-1:0] tag;
    integer mode, tick=0, received=0;
    always #5 clk=!clk;
    ev_forest #(.LOG_GROUPS(LOG_GROUPS),.SEQ(SEQ),.EXTRA(EXTRA),.SKEW_LIMIT(LIMIT)) dut (
        .clocks(clocks),.resets_n({G{rst_n}}),.in_valid(in_valid),.in_ready(in_ready),
        .trip(trip),.cause(cause),.votes(votes),.clk(clk),.rst_n(rst_n),
        .ready(ready),.valid(valid),.fault(fault),.unavailable(unavailable),
        .timeout(timeout),.data(data),.tag(tag));
`ifdef EV_LATE
    defparam dut.group[0].local_tree.node[2].link.up.EXTRA=4;
`endif

    for (genvar g=0;g<G;g=g+1) begin : driver
        reg local_clk=0;
        always #(3+2*g) local_clk=!local_clk;
        assign clocks[g]=local_clk;
        integer i, elapsed=0, cost=0;
        reg blocked=0;
        assign stalled[g]=blocked;
        // Count every local cycle after boot, excluding only the cycles
        // stalled on votes or a full outbound mailbox.
        always @(posedge local_clk) if (rst_n && !trip[g]) begin
            if (dut.group[g].local_tree.state!=0 && !(in_ready[g] && !in_valid[g]) &&
                    !(dut.group[g].src_valid && !dut.group[g].src_ready))
                cost=cost+1;
            if (dut.group[g].src_valid && dut.group[g].src_ready) begin
                if (cost!==18+R*(PERIOD+11))
                    $fatal(1,"group %0d local cycles %0d",g,cost);
                cost=0;
            end
        end
        initial begin
            wait (rst_n);
            @(negedge local_clk);
            for (i=0;i<BATCHES*R;i=i+1) begin
                repeat ((i*3+g)%5) @(negedge local_clk);
                votes[g*L+:L]=inputs[i][g*L+:L];
                in_valid[g]=1;
                @(posedge local_clk);
                while (!in_ready[g]) @(posedge local_clk);
                @(negedge local_clk);
                in_valid[g]=0;
            end
        end
        always @(negedge local_clk) if (rst_n) begin
            if (dut.group[g].src_valid && !dut.group[g].src_ready) blocked<=1;
            if (dut.group[g].local_tree.active) begin
                if (dut.group[g].local_tree.phase!==elapsed%PERIOD ||
                    dut.group[g].local_tree.row!==elapsed/PERIOD)
                    $fatal(1,"group %0d phase/row at tick %0d",g,elapsed);
                elapsed=elapsed+1;
            end
            if (dut.group[g].local_tree.success) begin
                if (elapsed!=R*PERIOD) $fatal(1,"unexpected execution time %d",elapsed);
                elapsed=0;
            end
            if (trip[g] && (dut.group[g].src_valid || dut.group[g].local_tree.enable_links))
                $fatal(1,"group %0d did not isolate trip",g);
        end
    end

    // Disturb the observed interface only in negative tests. The fast
    // island can finish while another is running. No partial result may leak.
    initial begin
        if (!$value$plusargs("mode=%d",mode)) $fatal(1,"missing test mode");
        $readmemh("votes.hex",inputs);
        $readmemh("answers.hex",expected);
        #100; rst_n=1;
        case (mode)
            2: begin
                wait (dut.group[0].local_tree.state==4);
                force dut.group[0].local_tree.node[1].chip.uo_out=8'h00;
            end
            3: begin
                wait (dut.group[0].local_tree.active && dut.group[0].local_tree.row==R-1);
                force dut.group[0].local_tree.node[L].chip.uio_oe=8'h00;
                #1;
                if (dut.group[0].local_tree.enable_links!==0) $fatal(1,"missing gate");
            end
            4: begin
                wait (dut.group[0].local_tree.state==7 && dut.group[0].local_tree.index==R-1);
                force dut.group[0].local_tree.node[L+1].chip.uo_out=8'h01;
                force dut.group[0].local_tree.node[L].chip.uo_out=8'h00;
            end
            5: force dut.group[0].mailbox_link.src_seq=1;
            6: begin
                wait (dut.group[0].local_tree.state==6);
                force dut.group[0].local_tree.node[1].chip.uo_out=8'h00;
            end
        endcase
    end

    reg held=0;
    reg [R-1:0] held_data;
    reg [SEQ-1:0] held_tag;
    integer expected_cause;
    always @(negedge clk) if (rst_n) begin
        // Keep the first transaction blocked long enough to fill the second
        // batch, then intermittently stall the atomic join.
        ready = mode!=0 || (tick>6500 && tick%7>2);
    end
    always @(posedge clk) if (rst_n) begin
        tick=tick+1;
        if (tick>150000) $fatal(1,"timeout with %d results, cause %h",received,cause);
        if (mode==0) begin
            if (unavailable!==0 || fault!==0 || trip!==0) $fatal(1,"unexpected trip %h seq fault %b",cause,fault);
            if (held && (valid!==1 || data!==held_data || tag!==held_tag))
                $fatal(1,"unstable backpressure");
            held=valid && !ready;
            held_data=data;
            held_tag=tag;
            if (valid && ready) begin
                if (received>=BATCHES || tag!==received[SEQ-1:0] || data!==expected[received])
                    $fatal(1,"batch %d tag %d received %h expected %h",received,tag,data,expected[received]);
                received=received+1;
            end
            if (received==BATCHES) begin
                if (BATCHES>=2 && stalled[0]!==1) $fatal(1,"missing source backpressure");
                repeat (100) begin
                    @(posedge clk);
                    if (valid!==0 || fault!==0 || trip!==0) $fatal(1,"extra result or fault");
                end
                $display("PASS %0d islands x %0d chips, %0d batches x %0d rows, period %0d, delay %0d, %0d local cycles/batch",
                    G,2*L-1,BATCHES,R,PERIOD,EXTRA+3,18+R*(PERIOD+11));
                $finish;
            end
        end else begin
            if (valid!==0) $fatal(1,"published rejected batch %d",mode);
            if (mode==5 || mode==7 ? fault : trip[0]) begin
                case (mode)
                    2: expected_cause=1;
                    4: expected_cause=11;
                    5,7: expected_cause=0;
                    6: expected_cause=10;
                    default: expected_cause=8;
                endcase
                repeat (mode==7 ? 1200 : 500) begin
                    @(posedge clk);
                    if (valid!==0 || fault!==(mode==5 || mode==7) ||
                        timeout!==(mode==7) || cause[3:0]!==expected_cause)
                        $fatal(1,"mode %d unexpected cause %h fault %b",mode,cause,fault);
                end
                if (unavailable!==1) $fatal(1,"missing synchronized failure");
                if (mode==7 && dut.v[1]!==1) $fatal(1,"late peer never arrived");
                $display("PASS fault injection %0d, local reason %0d, receiver fault %b, no release",
                    mode,expected_cause,fault);
                $finish;
            end
        end
    end
endmodule
`default_nettype wire
