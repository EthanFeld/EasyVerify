`timescale 1ps/1ps
`default_nettype none
// One public TT interface per chip. The two books share no links. Each
// edge reverses direction between the order and the grant phases.
module tb;
    localparam integer N=24, ROWS=64, PERIOD=240, TOTAL=ROWS*PERIOD;
    localparam [7:0] INITIAL_UNITS=8'h9a;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    localparam [N-1:0] ALL={N{1'b1}};
    reg clk=0, rst_n=0, status=1;
    reg [1:0] cmd=CLEAR;
    reg [N-1:0] req=0;
    reg [7:0] data[0:N-1];
    wire [7:0] out[0:N-1], value[0:N-1], oe[0:N-1];
    reg [31:0] image[0:65*N-1];
    reg [7:0] tape[0:ROWS*N-1];
    integer profile, fault, pins_fd, rx_fd, physical=-1;
    // Suppress the bid reply only at bot 2's input. The book and all
    // other receivers still see the actual driven wire. At nominal delay
    // t=215 is the middle synchronized decision sample, t=218.
    wire drop=(fault>=1 && physical==215) || (fault==2 && physical==214);
    always #8333 clk=!clk;
    initial #1000000000 $fatal(1,"market timeout");

    // Heap positions 1..7 are internal nodes and 8..15 are bot ports.
    // Position 1 has the exchange as its parent. Undriven links read 0.
    tri0 [15:1] bid, ask;
    for (genvar h=1;h<=15;h=h+1) begin : links
        localparam integer BP=h/2, AP=h==1 ? 0 : 7+h/2;
        localparam integer BPORT=h==1 ? 0 : 1+h%2, APORT=h==1 ? 1 : BPORT;
        localparam integer BC=h<8 ? h : h+7, AC=h+7;
        localparam integer BUP=h<8 ? 0 : 1, AUP=h<8 ? 0 : 2;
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
    wire lag=oe[23][0] && value[23][0];
    wire [7:0] held;
    for (genvar b=0;b<8;b=b+1)
        assign held[b]=oe[15+b][0] ? value[15+b][0] : INITIAL_UNITS[b];
    wire [7:0] watch={price[0],price[1],held[4],held[0],price[0],{3{lag}}};

    for (genvar i=0;i<N;i=i+1) begin : chip
        wire [3:0] pads;
        if (i==0) assign pads={price,ask[1],bid[1]};
        else if (i<=7) assign pads={1'b0,bid[2*i+1],bid[2*i],bid[i]};
        else if (i<=14) begin
            localparam integer K=i-7;
            assign pads={1'b0,ask[2*K+1],ask[2*K],ask[K]};
        end else if (i<=22) begin
            localparam integer K=i-15;
            wire grant=K==2 && drop ? 1'b0 : bid[8+K];
            assign pads={watch[K],ask[8+K],grant,held[K]};
        end else assign pads={3'b0,lag};
        // Profiles 1 and 2 add two stages to every physical input,
        // including local readback. The TT synchronizers are unchanged.
        reg [3:0] d1,d2;
        always @(posedge clk) begin d1<=pads; d2<=d1; end
        // Profile 3 breaks the delay contract on just one order path.
        // Node 5 sees Pivot's bid one tick too late at the first sample.
        wire [3:0] normal=(profile==1 || profile==2) ? d2 : pads;
        wire [3:0] arrived;
        if (i==5) begin
            reg third;
            always @(posedge clk) third<=d2[1];
            assign arrived=profile==3 ? {pads[3:2],third,pads[0]} : normal;
        end else assign arrived=normal;
        tt_um_easyverify dut(
            .clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(data[i]),.uo_out(out[i]),
            .uio_in({req[i],cmd,status,arrived}),.uio_out(value[i]),.uio_oe(oe[i]));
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

    // Public pad contract, independently of tape values and winners.
    function [7:0] owner(input integer i,age);
        integer phase,k,level,up,down;
        begin
            phase=age%PERIOD;
            if (age<0) owner=0;
            else if (i==0) owner=phase<160 ? 0 : phase<176 ? 15 : 12;
            else if (i<=14) begin
                k=i<=7 ? i : i-7;
                level=k==1 ? 3 : k<=3 ? 2 : 1;
                up=32+32*level;
                down=224-16*level;
                if (phase<7 || (phase>=up && phase<up+20)) owner=1;
                else if (phase>=down && phase<down+16) owner=6;
                else owner=0;
            end else if (i==23) owner=1;
            else owner=age<2 ? 0 : (phase>=32 && phase<52) ? 7 : 1;
        end
    endfunction

    task exercise;
        integer i,t,age;
        reg [N-1:0] early;
        reg [7:0] previous[0:N-1];
        reg [7:0] token,expected;
        begin
            for (i=0;i<N;i=i+1) begin
                early[i]=profile==3 ? i!=17 : profile==0 || ((i+profile)%2==0);
                data[i]=0;
            end
            cmd=RUN; status=1; tick;
            req=early; tick; req=ALL; repeat(2) tick;
            for (i=0;i<N;i=i+1)
                if (out[i] !== (early[i] ? 8'h94 : 8'h10) || oe[i]!==0)
                    $fatal(1,"wrong launch edge at node %d status %h",i,out[i]);
            // Terminal extra clock covers the last HALT of any late nodes.
            for (t=0;t<=TOTAL;t=t+1) begin
                tick;
                physical=t;
                if (((fault>=1 && t==215) || (fault==2 && t==214)) && bid[10]!==1)
                    $fatal(1,"no true grant at injection tick %d",t);
                if (t && req!==0) $fatal(1,"host command during execution");
                for (i=0;i<N;i=i+1) begin
                    age=t-(early[i] ? 0 : 1);
                    expected=(age<TOTAL-1 ? 8'h90 : 8'h50) | (t<3 ? 4 : 0);
                    if (out[i]!==expected)
                        $fatal(1,"status %h expected %h at node %d tick %d",out[i],expected,i,t);
                    token={oe[i][3:0],value[i][3:0]&oe[i][3:0]};
                    if ((^token)===1'bx || (age<TOTAL && oe[i]!==owner(i,age)))
                        $fatal(1,"invalid drive %h at node %d tick %d",oe[i],i,t);
                    if ((age<0 && token!==0) || (age>=TOTAL && token!==previous[i]))
                        $fatal(1,"boundary drive at node %d tick %d",i,t);
                    previous[i]=token;
                    if (i) $fwrite(pins_fd," ");
                    $fwrite(pins_fd,"%02h",token);
                end
                $fwrite(pins_fd,"\n");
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

    initial begin
        if (!$value$plusargs("profile=%d",profile) || profile<0 || profile>3)
            $fatal(1,"expected +profile=0, 1, 2 or 3");
        if (!$value$plusargs("fault=%d",fault)) fault=0;
        if (fault<0 || fault>2) $fatal(1,"expected +fault=0, 1 or 2");
        if (profile==3 && fault!=0) $fatal(1,"profile 3 isolates delay without grant faults");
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
        $display("PASS %0d public wrappers, %0d rows, profile %0d, fault %0d",N,ROWS,profile,fault);
        $finish;
    end
endmodule
`default_nettype wire
