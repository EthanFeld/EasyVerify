`timescale 1ps/1ps
`default_nettype none
// One public TT interface per chip. The two books share no links. Each
// edge reverses direction between the order and the grant phases.
module tb #(parameter integer D=6);
    localparam integer B=1<<D, BOT=2*B-1, N=3*B, ROWS=64;
    localparam integer GRANT=64+32*D, PERIOD=96+48*D, TOTAL=ROWS*PERIOD;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    localparam [N-1:0] ALL={N{1'b1}};
    reg clk=0, rst_n=0, status=1;
    reg [1:0] cmd=CLEAR;
    reg [N-1:0] req=0;
    reg [7:0] data[0:N-1];
    wire [7:0] out[0:N-1], value[0:N-1], oe[0:N-1];
    reg [31:0] image[0:65*N-1];
    reg [7:0] tape[0:ROWS*N-1];
    reg [7:0] units[0:B-1], watch[0:B-1];
    integer pins_fd,rx_fd;
    always #8333 clk=!clk;
    initial #1000000000 $fatal(1,"market timeout");

    // Both books use heap indices 1..B-1 for merges and B..2*B-1
    // for bot ports. The two root wires both meet the exchange.
    tri0 [2*B-1:1] bid,ask;
    for (genvar h=1;h<2*B;h=h+1) begin : links
        localparam integer BP=h/2, AP=h==1 ? 0 : B-1+h/2;
        localparam integer BPORT=h==1 ? 0 : 1+h%2, APORT=h==1 ? 1 : BPORT;
        localparam integer BC=h<B ? h : h+B-1, AC=h+B-1;
        localparam integer BUP=h<B ? 0 : 1, AUP=h<B ? 0 : 2;
        assign bid[h]=oe[BP][BPORT] ? value[BP][BPORT] : 1'bz;
        assign bid[h]=oe[BC][BUP] ? value[BC][BUP] : 1'bz;
        assign ask[h]=oe[AP][APORT] ? value[AP][APORT] : 1'bz;
        assign ask[h]=oe[AC][AUP] ? value[AC][AUP] : 1'bz;
        always @(negedge clk) if (rst_n) begin
            if (oe[BP][BPORT] && oe[BC][BUP]) $fatal(1,"bid contention at link %d",h);
            if (oe[AP][APORT] && oe[AC][AUP]) $fatal(1,"ask contention at link %d",h);
        end
    end

    wire [1:0] price=oe[0][3:2]&value[0][3:2];
    wire lag=oe[N-1][0] && value[N-1][0];
    wire [B-1:0] held;
    for (genvar b=0;b<B;b=b+1)
        assign held[b]=oe[BOT+b][0] ? value[BOT+b][0] : units[b][0];
    wire [B+2:0] signals={price,lag,held};

    for (genvar i=0;i<N;i=i+1) begin : chip
        wire [3:0] pads;
        if (i==0) assign pads={price,ask[1],bid[1]};
        else if (i<B) assign pads={1'b0,bid[2*i+1],bid[2*i],bid[i]};
        else if (i<BOT) begin
            localparam integer K=i-(B-1);
            assign pads={1'b0,ask[2*K+1],ask[2*K],ask[K]};
        end else if (i<N-1) begin
            localparam integer K=i-BOT;
            assign pads={signals[watch[K]],ask[B+K],bid[B+K],held[K]};
        end else assign pads={3'b0,lag};
        tt_um_easyverify dut(
            .clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(data[i]),.uo_out(out[i]),
            .uio_in({req[i],cmd,status,pads}),.uio_out(value[i]),.uio_oe(oe[i]));
    end

    task tick;
        begin @(negedge clk); end
    endtask
    task command(input [1:0] opcode,input [N-1:0] mask);
        integer i;
        begin
            cmd=opcode; status=1; tick;
            req=mask; repeat(3) tick;
            for (i=0;i<N;i=i+1)
                if (out[i][2]!==mask[i] || out[i][3]!==0 || oe[i]!==0)
                    $fatal(1,"bad load command %d node %d status %h",opcode,i,out[i]);
            req=0; repeat(3) tick;
            for (i=0;i<N;i=i+1)
                if (out[i][2]!==0) $fatal(1,"stuck echo at node %d",i);
        end
    endtask
    task load;
        integer i,r,w,b,longest;
        reg [N-1:0] mask;
        begin
            longest=0;
            for (i=0;i<N;i=i+1) begin
                if ((^image[65*i])===1'bx || image[65*i]<1 || image[65*i]>64)
                    $fatal(1,"bad image size at node %d",i);
                if (image[65*i]>longest) longest=image[65*i];
                data[i]=0;
            end
            command(CLEAR,ALL);
            for (w=1;w<=longest;w=w+1)
                for (b=0;b<4;b=b+1) begin
                    for (i=0;i<N;i=i+1) begin
                        mask[i]=w<=image[65*i];
                        data[i]=image[65*i+w][8*b+:8];
                        if (mask[i] && (^data[i])===1'bx) $fatal(1,"missing instruction");
                    end
                    command(PUSH,mask);
                end
            for (i=0;i<N;i=i+1) begin
                if (out[i]!==8'h10) $fatal(1,"image not ready at node %d",i);
                data[i]=8'hb0;
            end
            command(CLEAR,ALL);
            for (r=0;r<ROWS;r=r+1) begin
                for (i=0;i<N;i=i+1) begin
                    data[i]=tape[N*r+i];
                    if ((^data[i])===1'bx) $fatal(1,"missing TX at row %d node %d",r,i);
                end
                command(PUSH,ALL);
            end
        end
    endtask

    // The pad calendar is independent of orders and prices. Precompute it
    // once for every node and phase. Only the first two clocks at startup
    // differ from steady state since bot inventory has not yet been driven.
    reg [7:0] owner[0:N*PERIOD-1];
    task calendar;
        integer i,p,k,level,up,down;
        begin
            for (i=0;i<N;i=i+1) begin
                k=i<B ? i : i-(B-1);
                level=D;
                while (k>1) begin k=k/2; level=level-1; end
                up=32+32*level;
                down=GRANT+16*(D-level+1);
                for (p=0;p<PERIOD;p=p+1) begin
                    if (i==0) owner[N*p+i]=p<GRANT ? 0 : p<GRANT+16 ? 15 : 12;
                    else if (i==N-1) owner[N*p+i]=1;
                    else if (i>=BOT) owner[N*p+i]=(p>=32 && p<52) ? 7 : 1;
                    else if (p<7 || (p>=up && p<up+20)) owner[N*p+i]=1;
                    else owner[N*p+i]=(p>=down && p<down+16) ? 6 : 0;
                end
            end
        end
    endtask

    task exercise;
        integer i,t,base;
        reg [7:0] previous[0:N-1];
        reg [7:0] token,expected,en;
        begin
            for (i=0;i<N;i=i+1) data[i]=0;
            cmd=RUN; status=1; tick;
            req=ALL; repeat(3) tick;
            for (i=0;i<N;i=i+1)
                if (out[i]!==8'h94 || oe[i]!==0)
                    $fatal(1,"wrong launch edge at node %d status %h",i,out[i]);
            // Include one held clock after all HALTs in the pad log.
            for (t=0;t<=TOTAL;t=t+1) begin
                tick;
                if (t && req!==0) $fatal(1,"host command during execution");
                expected=(t<TOTAL-1 ? 8'h90 : 8'h50) | (t<3 ? 4 : 0);
                base=N*(t==TOTAL ? PERIOD-1 : t%PERIOD);
                for (i=0;i<N;i=i+1) begin
                    if (out[i]!==expected)
                        $fatal(1,"status %h expected %h at node %d tick %d",out[i],expected,i,t);
                    en=(t<2 && i>=BOT && i<N-1) ? 0 : owner[base+i];
                    token={oe[i][3:0],value[i][3:0]&oe[i][3:0]};
                    if ((^token)===1'bx || oe[i]!==en)
                        $fatal(1,"invalid drive %h at node %d tick %d",oe[i],i,t);
                    if (t==TOTAL-1) previous[i]=token;
                    if (t==TOTAL && token!==previous[i])
                        $fatal(1,"boundary drive at node %d tick %d",i,t);
                    if (i<N-1) $fwrite(pins_fd,"%02h ",token);
                    else $fwrite(pins_fd,"%02h\n",token);
                end
                req=0;
            end
        end
    endtask

    task readback;
        integer i,r;
        begin
            status=0; cmd=CLEAR;
            for (i=0;i<N;i=i+1) data[i]=8'h80;
            repeat(3) tick;
            for (i=0;i<N;i=i+1)
                if (out[i]!==ROWS[7:0]) $fatal(1,"commit count %h at node %d",out[i],i);
            for (r=0;r<ROWS;r=r+1) begin
                for (i=0;i<N;i=i+1) data[i]=r;
                repeat(3) tick;
                for (i=0;i<N;i=i+1) begin
                    if ((^out[i])===1'bx) $fatal(1,"unknown RX at row %d node %d",r,i);
                    if (i) $fwrite(rx_fd," ");
                    $fwrite(rx_fd,"%02h",out[i]);
                end
                $fwrite(rx_fd,"\n");
            end
        end
    endtask

    initial begin : test
        integer j;
        if (D<3 || D>7) $fatal(1,"expected D=3..7");
        $readmemh("initial.hex",units);
        $readmemh("watch.hex",watch);
        for (j=0;j<B;j=j+1) begin
            if ((^units[j])===1'bx || units[j]>1 || (^watch[j])===1'bx || watch[j]>B+2)
                $fatal(1,"invalid inventory or watch source for bot %d",j);
        end
        calendar;
        $readmemh("images.hex",image);
        $readmemh("rows.hex",tape);
        pins_fd=$fopen("pins.txt","w");
        rx_fd=$fopen("rx.txt","w");
        if (!pins_fd || !rx_fd) $fatal(1,"could not open output logs");
        repeat(5) tick; rst_n=1; tick;
        load;
        exercise;
        readback;
        $fclose(pins_fd); $fclose(rx_fd);
        $display("PASS %0d wrappers, %0d bots, %0d rows, %0d clocks",N,B,ROWS,TOTAL);
        $finish;
    end
endmodule
`default_nettype wire
