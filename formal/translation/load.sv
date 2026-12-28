`timescale 1ns/1ps
`default_nettype none
// Public-port loading, single-lane mode. Hierarchical references are
// observations only. Check at the RUN echo before the first issue edge.
module load;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    reg clk=0, rst_n=0, req=0;
    reg [1:0] cmd=0;
    reg [7:0] data=0;
    wire [7:0] status, value, oe;
    tt_um_easyverify dut (
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(data), .uo_out(status), .uio_in({req,cmd,1'b1,4'b0}),
        .uio_out(value), .uio_oe(oe)
    );
    always #5 clk=~clk;

    integer image, total, words, binary, reference;
    integer i, raw, mismatches;
    reg [31:0] expected [0:63];
    reg [7:0] tx;

    task automatic echo;
        input level;
        integer timeout;
        begin
            timeout=8;
            while (status[2]!==level && timeout>0) begin
                @(negedge clk);
                timeout=timeout-1;
            end
            if (status[2]!==level)
                $fatal(1,"image %0d echo timeout cmd=%d req=%b",image,cmd,level);
        end
    endtask
    task automatic send;
        input [1:0] op;
        input [7:0] payload;
        begin
            cmd=op;
            data=payload;
            @(negedge clk);
            req=1;
            echo(1);
            if (status[3]!==0)
                $fatal(1,"image %0d rejected cmd=%d byte=%0d status=%h",image,cmd,i,status);
            req=0;
        end
    endtask

    initial begin
        if (!$value$plusargs("count=%d",total) || total<1) $fatal(1,"missing image count");
        binary=$fopen("load.bin","rb");
        reference=$fopen("load.words","r");
        if (!binary || !reference) $fatal(1,"missing loader input");
        repeat (4) @(negedge clk);
        rst_n=1;
        repeat (3) @(negedge clk);

        // Keep RAM live across images. CLEAR must rearm even if the
        // previous program loops, waits or has already stopped.
        for (image=0;image<=total;image=image+1) begin
            if ($fscanf(reference,"%d %h",words,tx)!=2 || words<1 || words>64)
                $fatal(1,"image %0d bad reference header",image);
            for (i=0;i<words;i=i+1)
                if ($fscanf(reference,"%h",expected[i])!=1)
                    $fatal(1,"image %0d missing word %0d",image,i);
            send(CLEAR,0);
            if (status!==8'h04 || oe!==0 || value!==0)
                $fatal(1,"image %0d CLEAR failed status=%h",image,status);
            echo(0);
            for (i=0;i<4*words;i=i+1) begin
                raw=$fgetc(binary);
                if (raw<0) $fatal(1,"image %0d short input byte=%0d",image,i);
                // The final control flips a legal STEP duration in transit.
                send(PUSH,raw[7:0] ^ (image==total && i==0 ? 8'h01 : 8'h00));
                if (status[1:0]!==i[1:0]+2'd1 || status[7:5]!==0)
                    $fatal(1,"image %0d PUSH phase byte=%0d status=%h",image,i,status);
                echo(0);
            end
            if (status!==8'h10 || dut.words!==words[6:0])
                $fatal(1,"image %0d incomplete load words=%d status=%h",image,dut.words,status);
            send(RUN,tx);
            if (status!==8'h94 || oe!==0 || value!==0 ||
                {dut.paired,dut.burst,dut.lane_b.running}!==3'b000 ||
                {dut.lane_a.running,dut.lane_a.done,dut.lane_a.fault}!==3'b100 ||
                {dut.lane_a.pc,dut.lane_a.elapsed,dut.lane_a.remaining}!==26'd0 ||
                {dut.lane_a.shift,dut.lane_a.rx,dut.lane_a.value,dut.lane_a.oe}!=={tx,16'd0})
                $fatal(1,"image %0d RUN state mismatch status=%h tx=%h",image,status,tx);
            mismatches=0;
            for (i=0;i<words;i=i+1) begin
                if (dut.lane_a.mem[i]!==expected[i]) begin
                    mismatches=mismatches+1;
                    if (image!=total || i!=0 || dut.lane_a.mem[i]!== (expected[i]^32'd1))
                        $fatal(1,"image %0d word %0d expected %h got %h",
                            image,i,expected[i],dut.lane_a.mem[i]);
                end
            end
            if (dut.lane_a.insn!==dut.lane_a.mem[0] ||
                dut.lane_a.retire!==(expected[0][31:30]==2'b11))
                $fatal(1,"image %0d initial fetch mismatch",image);
            if (image==total) begin
                if (mismatches!=1) $fatal(1,"corrupted PUSH escaped comparison");
                $display("DETECTED corrupted PUSH");
            end else $display("LOADED %0d %0d",image,words);
            echo(0);
        end
        if ($fgetc(binary)!=-1) $fatal(1,"unused input bytes");
        $fclose(binary);
        $fclose(reference);
        $finish;
    end
endmodule
`default_nettype wire
