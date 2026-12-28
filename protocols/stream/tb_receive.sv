`timescale 1ps/1ps
`default_nettype none
// Same receiver-side firmware for the direct link and the corruption replay.
// The only packet inputs to the bank are the listener DATA and VALID pads.
module residue_bank #(
    parameter FOLD=1, JUDGE=1,
    parameter C0=1, C1=1, C2=1, C3=1, C4=1, C5=1, C6=1, C7=1
)(input wire clk,rst_n, input wire [7:0] roe,rv,rout);
    wire [7:0] foe,fv,fout,joe,jv,jout;
    wire [7:0] coe[0:7],cv[0:7],status[0:7];
    wire valid=roe[3] && rv[3];
    wire data=roe[2] && rv[2];
    wire command=foe[3] && fv[3];
    wire result=joe[0] && jv[0];
    tri0 q0;
    assign q0=coe[0][0] ? cv[0][0] : 1'bz;
    assign q0=coe[6][0] ? cv[6][0] : 1'bz;
    wire [7:0] q,done;
    for (genvar g=0;g<8;g=g+1) begin
        assign q[g]=coe[g][0] && cv[g][0];
        assign done[g]=status[g][6];
    end
    endpoint #("c0.hex",C0) c0 (clk,rst_n,{1'b0,command,q[1],q0},coe[0],cv[0],status[0]);
    endpoint #("c1.hex",C1) c1 (clk,rst_n,{1'b0,command,q[2],q[1]},coe[1],cv[1],status[1]);
    endpoint #("c2.hex",C2) c2 (clk,rst_n,{1'b0,command,q[3],q[2]},coe[2],cv[2],status[2]);
    endpoint #("c3.hex",C3) c3 (clk,rst_n,{1'b0,command,q[4],q[3]},coe[3],cv[3],status[3]);
    endpoint #("c4.hex",C4) c4 (clk,rst_n,{1'b0,command,q[5],q[4]},coe[4],cv[4],status[4]);
    endpoint #("c5.hex",C5) c5 (clk,rst_n,{1'b0,command,1'b0,q[5]},coe[5],cv[5],status[5]);
    endpoint #("c6.hex",C6) c6 (clk,rst_n,{1'b0,command,q[7],q0},coe[6],cv[6],status[6]);
    endpoint #("c7.hex",C7) c7 (clk,rst_n,{1'b0,command,1'b0,q[7]},coe[7],cv[7],status[7]);
    endpoint #("fold.hex",FOLD) fold (clk,rst_n,{command,q0,valid,data},foe,fv,fout);
    endpoint #("judge.hex",JUDGE) judge (clk,rst_n,{command,q0,valid,result},joe,jv,jout);

    integer width=0,index=0;
    wire bank_done=width==5 ? &done[7:6] : &done[5:0];
    wire finished=bank_done && rout[6] && fout[6] && jout[6];
    reg active=0, locked=0, previous_rx, previous_result;
    reg [1:0] slot;
    integer high_ticks,pulses,valid_bits,rx_ticks,result_ticks,accepts,k;
    integer durations[0:127];
    reg sampled[0:127];

    // Observe each complete clock before the next rising edge. The judge
    // uses P0 at startup to read its mode. Only its later pulse counts.
    always @(negedge clk) if (active) begin
        if ((roe!==0 && roe!==12) || (foe!==0 && foe!==8) || (joe!==0 && joe!==1))
            $fatal(1,"unexpected receiver, fold or judge enables %h %h %h",roe,foe,joe);
        for (k=0;k<8;k=k+1) begin
            if (coe[k]!==0 && (coe[k]!==1 || ((width==5)!=(k>=6))))
                $fatal(1,"unexpected slice %d drive at frame %d",k,index);
        end
        if (coe[0][0] && coe[6][0]) $fatal(1,"CRC contention");
        if (roe===12) begin
            if (rx_ticks && !previous_rx) $fatal(1,"gap in decoded stream");
            if (rx_ticks%40==0) begin
                slot=rv[3:2];
                if (valid) valid_bits=valid_bits+1;
                else if (slot!==0) $fatal(1,"invalid unstuff slot");
            end
            if (slot!==rv[3:2]) $fatal(1,"mid-cell decoded transition");
            rx_ticks=rx_ticks+1;
        end
        previous_rx=roe===12;
        if (command) begin
            if (high_ticks==0) begin
                if (pulses>=128 || !(coe[0][0] || coe[6][0]) || (q0!==0 && q0!==1))
                    $fatal(1,"missing or excessive CRC output at frame %d, pulse %d",index,pulses);
                sampled[pulses]=q0;
            end
            high_ticks=high_ticks+1;
        end else if (high_ticks) begin
            durations[pulses]=high_ticks;
            pulses=pulses+1;
            high_ticks=0;
        end
        if (locked) begin
            if (fold.request || judge.request ||
                c0.request || c1.request || c2.request || c3.request ||
                c4.request || c5.request || c6.request || c7.request)
                $fatal(1,"host command during frame %d",index);
            if (result) begin
                if (roe!==0 || !rx_ticks || !rout[6]) $fatal(1,"early accept pulse at frame %d",index);
                if (!previous_result) accepts=accepts+1;
                result_ticks=result_ticks+1;
            end
            previous_result=result;
        end
    end

    task load;
        begin
            c0.load; c1.load; c2.load; c3.load; c4.load; c5.load; c6.load; c7.load;
            fold.load; judge.load;
        end
    endtask

    task launch(input integer bits, shot);
        begin
            width=bits; index=shot;
            high_ticks=0; pulses=0; valid_bits=0; rx_ticks=0; accepts=0; result_ticks=0;
            previous_rx=0; previous_result=0; active=1;
            if (width==5) begin
                c6.send(2,0); c7.send(2,0);
            end else begin
                c0.send(2,0); c1.send(2,0); c2.send(2,0);
                c3.send(2,0); c4.send(2,0); c5.send(2,0);
            end
            fold.send(2,0);
            judge.send(2,width==5 ? 1 : 0);
            repeat (6) @(negedge clk);
            locked=1;
        end
    endtask

    task check_result(input integer n, expected, fd);
        integer j;
        begin
            locked=0; active=0;
            if (!finished)
                $fatal(1,"receive timeout at frame %d, rx %h fold %h judge %h",index,rout,fout,jout);
            fold.check(8'h50);
            judge.check(expected ? 8'h50 : 8'h70);
            for (j=0;j<8;j=j+1) begin
                if (coe[j]!==0) $fatal(1,"slice %d did not release",j);
                if ((width==5)==(j>=6) && status[j]!==8'h50)
                    $fatal(1,"slice %d failed at frame %d",j,index);
            end
            if (roe!==0 || foe!==0 || joe!==0) $fatal(1,"receive pad left driven");
            if (rx_ticks!=(n-3)*40 || high_ticks || pulses!=valid_bits+1)
                $fatal(1,"frame %d: %d RX clocks, %d valid, %d CRC commands",index,rx_ticks,valid_bits,pulses);
            if (accepts!=expected || result_ticks!=32*expected)
                $fatal(1,"frame %d: %d accepts, %d high clocks",index,accepts,result_ticks);
            $fwrite(fd,"%0d %0d",accepts,durations[0]);
            for (j=1;j<pulses;j=j+1) $fwrite(fd,",%0d",durations[j]);
            $fwrite(fd," ");
            for (j=0;j<pulses;j=j+1) $fwrite(fd,"%0d",sampled[j]);
            $fwrite(fd,"\n");
        end
    endtask
endmodule

// The only packet input here is a recording of J, K and SE0 levels.
// Both the CRC update and the final decision run on loaded firmware.
module tb_receive #(
    parameter FOLD=1, JUDGE=1, RECEIVE=58,
    parameter C0=1, C1=1, C2=1, C3=1, C4=1, C5=1, C6=1, C7=1
);
    reg clk=0, rst_n=0;
    reg [1:0] bus=2;
    always #8333 clk=!clk;
    initial #1000000000000 $fatal(1,"receive simulation timeout");

    wire [7:0] roe,rv,rout;
    endpoint #("receiver.hex",RECEIVE) rx (clk,rst_n,{rv[3:2],bus},roe,rv,rout);
    residue_bank #(FOLD,JUDGE,C0,C1,C2,C3,C4,C5,C6,C7) bank(clk,rst_n,roe,rv,rout);
    integer width,index,expected,n;
    reg locked=0;
    always @(negedge clk) if (locked && rx.request) $fatal(1,"intervening host command");
    integer fd,vectors,shots,guard,j,symbol;
    reg [1:0] line[0:127];
    initial begin
        vectors=$fopen("receive.txt","r");
        fd=$fopen("damage-wire.txt","w");
        if (!vectors || !fd || $fscanf(vectors,"%d",shots)!=1 || shots<1) $fatal(1,"receive vectors");
        repeat (6) @(negedge clk);
        rst_n=1;
        bank.load; rx.load;
        for (index=0;index<shots;index=index+1) begin
            if ($fscanf(vectors,"%d %d %d",width,expected,n)!=3 || (width!=5 && width!=16) ||
                (expected!=0 && expected!=1) || n<4 || n>128)
                $fatal(1,"bad receive vector %d",index);
            for (j=0;j<n;j=j+1) begin
                if ($fscanf(vectors,"%d",symbol)!=1 || symbol<0 || symbol>2)
                    $fatal(1,"invalid cell");
                line[j]=symbol;
            end
            bank.launch(width,index);
            rx.send(2,0);
            locked=1;
            repeat (32) @(negedge clk);
            for (j=0;j<n;j=j+1) begin
                bus=line[j];
                repeat (40) @(negedge clk);
            end
            bus=2;
            for (guard=32+n*40;guard<6500 && !bank.finished;guard=guard+1) @(negedge clk);
            repeat (2) @(negedge clk);
            locked=0;
            rx.check(8'h50);
            bank.check_result(n,expected,fd);
        end
        $fclose(vectors); $fclose(fd);
        $display("PASS autonomous receive: %0d frames, CRC verdict pulses and pin release",shots);
        $finish;
    end
endmodule
`default_nettype wire
