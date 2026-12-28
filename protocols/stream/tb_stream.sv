`timescale 1ps/1ps
`default_nettype none
// Unmodified Tiny Tapeout wrappers. The endpoint helpers in tb_target.v
// drive only their public loaders. The final RUN starts the serializer.
module tb_stream #(
    parameter FOLD=1, JUDGE=1, FRAMER=1, SERIAL=62, RECEIVE=58, DEVICE=59,
    parameter C0=1, C1=1, C2=1, C3=1, C4=1, C5=1, C6=1, C7=1
);
    reg clk=0, rst_n=0;
    always #8333 clk=!clk;
    initial #1000000000000 $fatal(1,"stream simulation timeout");

    wire [7:0] soe,sv,so,foe,fv,fo,doe,dv,dout,roe,rv,rout;
    wire [7:0] coe[0:7], cv[0:7], status[0:7];
    wire req=soe[3] && sv[3];
    wire stream=foe[0] && fv[0];
    wire command=foe[3] && fv[3];
    wire [1:0] bus=soe[0] ? sv[1:0] : doe[0] ? dv[1:0] : 2;

    // Only one bank may drive q0. Both see the same control wire.
    tri0 q0;
    assign q0=coe[0][0] ? cv[0][0] : 1'bz;
    assign q0=coe[6][0] ? cv[6][0] : 1'bz;
    wire [7:0] q;
    for (genvar g=0;g<8;g=g+1)
        assign q[g]=coe[g][0] && cv[g][0];

    // For the negative control only, invert one sample of feedback.
    // Count from the first high seen on the physical command wire.
    integer peer=0, age=-1;
    wire damaged=(peer==3 && age==12);
    wire heard=command ^ damaged;
    endpoint #("c0.hex",C0) c0 (clk,rst_n,{1'b0,heard,q[1],q0},coe[0],cv[0],status[0]);
    endpoint #("c1.hex",C1) c1 (clk,rst_n,{1'b0,heard,q[2],q[1]},coe[1],cv[1],status[1]);
    endpoint #("c2.hex",C2) c2 (clk,rst_n,{1'b0,heard,q[3],q[2]},coe[2],cv[2],status[2]);
    endpoint #("c3.hex",C3) c3 (clk,rst_n,{1'b0,heard,q[4],q[3]},coe[3],cv[3],status[3]);
    endpoint #("c4.hex",C4) c4 (clk,rst_n,{1'b0,heard,q[5],q[4]},coe[4],cv[4],status[4]);
    endpoint #("c5.hex",C5) c5 (clk,rst_n,{1'b0,heard,1'b0,q[5]},coe[5],cv[5],status[5]);
    endpoint #("c6.hex",C6) c6 (clk,rst_n,{1'b0,heard,q[7],q0},coe[6],cv[6],status[6]);
    endpoint #("c7.hex",C7) c7 (clk,rst_n,{1'b0,heard,1'b0,q[7]},coe[7],cv[7],status[7]);

    endpoint #("frame.hex",FRAMER) frame (clk,rst_n,{command,q0,req,stream},foe,fv,fo);
    endpoint #("serializer.hex",SERIAL) ser (clk,rst_n,{req,stream,bus},soe,sv,so);
    endpoint #("receiver.hex",RECEIVE) rx (clk,rst_n,{rv[3:2],bus},roe,rv,rout);
    endpoint #("fixed.hex",DEVICE) dev (clk,rst_n,{2'b00,bus},doe,dv,dout);

    residue_bank #(FOLD,JUDGE,C0,C1,C2,C3,C4,C5,C6,C7) bank(clk,rst_n,roe,rv,rout);

    integer index=0, width=0, tx,rx_ticks,reply,valid,requests,pulses,high_ticks,flips,k;
    reg active=0, locked=0, prev_req, prev_tx, prev_rx, prev_reply;
    reg [1:0] sent[0:127], slots[0:127], response[0:31];
    integer durations[0:95];
    wire [7:0] done;
    for (genvar h=0;h<8;h=h+1)
        assign done[h]=status[h][6];
    wire bank_done=width==5 ? &done[7:6] : &done[5:0];

    // Observe after the rising edge, using pad levels and enables only.
    // Nothing in this monitor drives a chip on a normal packet.
    always @(negedge clk) if (active) begin
        if (locked && (frame.request || ser.request || rx.request || dev.request ||
                c0.request || c1.request || c2.request || c3.request ||
                c4.request || c5.request || c6.request || c7.request))
            $fatal(1,"host intervened after launch at frame %d",index);
        if ((soe!==0 && soe!==8 && soe!==11) || (foe & 8'hf6)!==0 ||
            (doe!==0 && doe!==3) || (roe!==0 && roe!==12) || (soe[0] && doe[0]))
            $fatal(1,"pin ownership at frame %d",index);
        for (k=0;k<8;k=k+1) begin
            if (coe[k]!==0 && (coe[k]!==1 || ((width==5)!=(k>=6))))
                $fatal(1,"unexpected slice drive %d at frame %d",k,index);
        end
        if (coe[0][0] && coe[6][0]) $fatal(1,"CRC contention");
        if (req && !prev_req) requests=requests+1;
        prev_req=req;
        if (age>=0) age=age+1;
        else if (command) age=0;
        if (command) high_ticks=high_ticks+1;
        else if (high_ticks!=0) begin
            if (pulses>=96) $fatal(1,"excess CRC commands");
            durations[pulses]=high_ticks;
            pulses=pulses+1;
            high_ticks=0;
        end
        if (roe===12) begin
            if (rx_ticks>=5120 || tx-rx_ticks!=24 || (rx_ticks && !prev_rx))
                $fatal(1,"receiver alignment at frame %d",index);
            if (rx_ticks%40==0) begin
                slots[rx_ticks/40]=rv[3:2];
                if (rv[3]===1) valid=valid+1;
                else if (rv[3:2]!==0) $fatal(1,"invalid stuff slot");
            end
            if (rv[3:2]!==slots[rx_ticks/40]) $fatal(1,"mid-cell receiver transition");
            rx_ticks=rx_ticks+1;
        end
        prev_rx=roe===12;
        if (soe[0] || doe[0]) begin
            if (bus!==0 && bus!==1 && bus!==2) $fatal(1,"SE1 or unknown line level");
            if (soe[0]) begin
                if (tx>=5120 || reply || (tx && !prev_tx)) $fatal(1,"invalid transmitter span");
                if (tx%40==0) sent[tx/40]=bus;
                if (sent[tx/40]!==bus) $fatal(1,"mid-cell transmitter transition");
                tx=tx+1;
            end else begin
                if (reply>=1280 || prev_tx || !tx || (reply && !prev_reply))
                    $fatal(1,"invalid peer span");
                if (reply%40==0) response[reply/40]=bus;
                if (response[reply/40]!==bus) $fatal(1,"mid-cell peer transition");
                reply=reply+1;
            end
        end
        prev_tx=soe[0];
        prev_reply=doe[0];
    end
    always @(posedge clk) if (active && damaged) flips=flips+1;

    integer fd,rf,vectors,shots,guard,n,j,byte_in;
    initial begin
        vectors=$fopen("vectors.txt","r");
        fd=$fopen("wire.txt","w");
        rf=$fopen("receive-wire.txt","w");
        if (!vectors || !rf || !fd || $fscanf(vectors,"%d",shots)!=1 || shots<1) $fatal(1,"vectors");
        repeat (6) @(negedge clk);
        rst_n=1;
        c0.load; c1.load; c2.load; c3.load; c4.load; c5.load; c6.load; c7.load;
        frame.load; ser.load; rx.load; dev.load; bank.load;

        // A missing producer and a missing request must both fail closed.
        ser.send(2,0);
        wait (so[6]); ser.check(8'h70);
        if (soe!==0) $fatal(1,"missing stream left serializer driving");
        frame.send(0,8'hb0); frame.send(1,0); frame.send(2,0);
        wait (fo[6]); frame.check(8'h70);
        if (foe!==0) $fatal(1,"missing request left framer driving");

        for (index=0;index<shots;index=index+1) begin
            if ($fscanf(vectors,"%d %d %d",width,peer,n)!=3 || (width!=5 && width!=16) ||
                n<1 || n>64 || peer<0 || peer>3 || (peer && width!=5))
                $fatal(1,"bad vector %d",index);
            frame.send(0,8'hb0);
            for (j=0;j<n;j=j+1) begin
                if ($fscanf(vectors,"%x",byte_in)!=1 || byte_in>255 || byte_in<0)
                    $fatal(1,"bad row");
                frame.send(1,byte_in[7:0]);
            end
            tx=0; rx_ticks=0; valid=0; reply=0; requests=0;
            pulses=0; high_ticks=0; age=-1; flips=0;
            prev_req=0; prev_tx=0; prev_rx=0; prev_reply=0;
            active=1;
            if (width==5) begin
                c6.send(2,0); c7.send(2,0);
            end else begin
                c0.send(2,0); c1.send(2,0); c2.send(2,0);
                c3.send(2,0); c4.send(2,0); c5.send(2,0);
            end
            bank.launch(width,index);
            if (peer) dev.send(2,0);
            rx.send(2,0); frame.send(2,0); ser.send(2,0);
            locked=1;
            for (guard=0;guard<7000 &&
                 !(so[6] && fo[6] && rout[6] && bank.finished && bank_done && (!peer || dout[6]));guard=guard+1)
                @(negedge clk);
            repeat (2) @(negedge clk);
            locked=0;
            active=0;
            if (guard>=7000) $fatal(1,"timeout at frame %d",index);
            bank.check_result(tx/40,peer!=3,rf);
            ser.check(8'h50); frame.check(8'h50); rx.check(8'h50);
            if (peer) dev.check(peer==1 ? 8'h50 : 8'h70);
            for (j=0;j<8;j=j+1) begin
                if (coe[j]!==0) $fatal(1,"slice %d did not release",j);
                if ((width==5)==(j>=6) && status[j]!==8'h50)
                    $fatal(1,"slice %d failed at frame %d",j,index);
            end
            if (soe!==0 || foe!==0 || roe!==0 || doe!==0) $fatal(1,"pad left driven");
            if (tx%40 || reply%40 || rx_ticks!=tx-120 || (peer==1)!=(reply!=0))
                $fatal(1,"bad packet boundary at frame %d",index);
            if ((width==5 && valid!=32) || (width==16 && (valid<32 || valid>96 || valid%8)))
                $fatal(1,"invalid decoded length at frame %d",index);
            if (high_ticks || pulses!=valid-16+1 || requests!=16+pulses || flips!=(peer==3))
                $fatal(1,"frame %d: %d commands, %d requests, %d valid, %d flips",index,pulses,requests,valid,flips);
            $fwrite(fd,"%0d",sent[0]);
            for (j=1;j<tx/40;j=j+1) $fwrite(fd,"%0d",sent[j]);
            $fwrite(fd," ");
            for (j=0;j<rx_ticks/40;j=j+1) $fwrite(fd,"%0d",slots[j]);
            $fwrite(fd," ");
            if (!reply) $fwrite(fd,"-");
            for (j=0;j<reply/40;j=j+1) $fwrite(fd,"%0d",response[j]);
            $fwrite(fd," %0d",durations[0]);
            for (j=1;j<pulses;j=j+1) $fwrite(fd,",%0d",durations[j]);
            $fwrite(fd,"\n");
        end
        $fclose(vectors); $fclose(rf); $fclose(fd);
        $display("PASS autonomous stream: %0d frames, startup timeouts and release checks",shots);
        $finish;
    end
endmodule
`default_nettype wire
