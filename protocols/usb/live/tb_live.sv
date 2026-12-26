`timescale 1ps/1ps
`default_nettype none
// All program images stay resident while the host changes only burst data.
// The fourth chip runs the unchanged, fixed 112.4 -> NAK peer for four cases.
module tb_live #(parameter SERIAL=62, FEED=12, DEVICE=59, RECEIVE=58);
    reg clk=0, fclk=0, rst_n=0;
    integer half;
    always #8333 clk=!clk;
    initial begin
        if (!$value$plusargs("HALF=%d",half)) $fatal(1,"missing source half period");
        forever #(half) fclk=!fclk;
    end
    initial #1000000000000 $fatal(1,"simulation timeout");
    wire [7:0] soe,sv,so,foe,fv,fo,doe,dv,dout,roe,rv,rout;
    integer damage=-1, tx_ticks=0, rx_ticks=0;
    reg [1:0] mask=0;
    reg [1:0] decoded[0:127];
    wire req=soe[3] && sv[3];
    wire stream=foe[0] && fv[0];
    wire [1:0] bus=soe[0] ? sv[1:0] : doe[0] ? dv[1:0] : 2;
    endpoint #("serializer.hex",SERIAL) ser (
        clk,rst_n,{req,stream,bus},soe,sv,so);
    endpoint #("feeder.hex",FEED) feed (
        fclk,rst_n,{2'b00,req,stream},foe,fv,fo);
    endpoint #("fixed.hex",DEVICE) dev (
        clk,rst_n,{2'b00,bus},doe,dv,dout);
    always @(posedge clk) if (soe[0]) tx_ticks<=tx_ticks+1;
    wire [1:0] heard=soe[0] && tx_ticks/40==damage ? bus^mask : bus;
    endpoint #("receiver.hex",RECEIVE) rx (
        clk,rst_n,{rv[3:2],heard},roe,rv,rout);

    integer fd, index=0, guard, shots, cell_tick=0, source_edges=0;
    reg [1:0] symbol;
    reg last_req=0;
    reg [1:0] owner=0;
    // Check every driven cycle and emit just the cell values to JS.
    always @(negedge clk) if (rst_n) begin
        if ((soe!==0 && soe!==8 && soe!==11) || (foe!==0 && foe!==1) ||
            (doe!==0 && doe!==3) || (soe[0] && doe[0]))
            $fatal(1,"bus ownership at frame %d",index);
        if (req && !last_req) source_edges=source_edges+1;
        last_req=req;
        if (roe===12) begin
            if (rx_ticks>=5120 || tx_ticks-rx_ticks!=24)
                $fatal(1,"receiver misaligned at %d / %d",tx_ticks,rx_ticks);
            if (rx_ticks%40==0) decoded[rx_ticks/40]=rv[3:2];
            if (rv[3:2]!==decoded[rx_ticks/40]) $fatal(1,"mid-bit decoded transition");
            rx_ticks=rx_ticks+1;
        end else if (roe!==0) $fatal(1,"unexpected receiver drive");
        if (soe[0] || doe[0]) begin
            if (bus!==0 && bus!==1 && bus!==2) $fatal(1,"SE1 or X");
            if (cell_tick==0) begin
                symbol=bus;
                if (owner!={doe[0],soe[0]}) begin
                    if (owner!=0) $fatal(1,"no idle gap");
                    owner={doe[0],soe[0]};
                    if (doe[0]) $fwrite(fd,"D ");
                    else $fwrite(fd,"S ");
                end
                $fwrite(fd,"%0d",symbol);
            end
            if (bus!==symbol || owner!=={doe[0],soe[0]})
                $fatal(1,"mid-cell transition");
            cell_tick=(cell_tick+1)%40;
        end else if (owner!=0) begin
            if (cell_tick!=0) $fatal(1,"short last cell");
            $fwrite(fd,"\n");
            owner=0;
        end
    end

    integer vectors,n,peer,j,q,byte_in;
    initial begin
        vectors=$fopen("vectors.txt","r");
        fd=$fopen("wire.txt","w");
        if (!vectors || !fd) $fatal(1,"file");
        repeat (6) @(negedge clk);
        rst_n=1;
        ser.load;
        feed.load;
        dev.load;
        rx.load;
        // No data: serializer must leave D+/D- released. No request:
        // feeder's first wait must time out without driving the stream.
        ser.send(2,0);
        wait (so[6]);
        ser.check(8'h70);
        if (soe!==0) $fatal(1,"serializer failed to release");
        feed.send(0,8'hb0);
        feed.send(1,8'hff);
        feed.send(2,0);
        wait (fo[6]);
        feed.check(8'h70);
        if (foe!==0) $fatal(1,"feeder failed to release");
        if ($fscanf(vectors,"%d",shots)!=1) $fatal(1,"case count");
        for (index=0;index<shots;index=index+1) begin
            q=$fscanf(vectors,"%d %d %d %d",n,peer,damage,mask);
            if (q!=4 || n<2 || n>64) $fatal(1,"bad vector");
            feed.send(0,8'hb0);
            for (j=0;j<n;j=j+1) begin
                if ($fscanf(vectors,"%x",byte_in)!=1) $fatal(1,"short vector");
                feed.send(1,byte_in[7:0]);
            end
            source_edges=0;
            tx_ticks=0;
            rx_ticks=0;
            if (peer) dev.send(2,0);
            rx.send(2,0);
            feed.send(2,0);
            ser.send(2,0);
            for (guard=0;guard<7000 && !(so[6] && fo[6] && rout[6] && (!peer || dout[6]));guard=guard+1)
                @(negedge clk);
            repeat (2) @(negedge clk);
            if (guard>=7000) $fatal(1,"stuck at frame %d",index);
            ser.check(8'h50);
            feed.check(8'h50);
            if (peer) dev.check(peer==1 ? 8'h50 : 8'h70);
            rx.check(damage<0 ? 8'h50 : 8'h70);
            if (soe!==0 || foe!==0 || doe!==0 || roe!==0) $fatal(1,"pin left driven");
            if (damage<0) begin
                if (rx_ticks%40 || rx_ticks!=tx_ticks-120) $fatal(1,"decoded size");
                $fwrite(fd,"R ");
                for (j=0;j<rx_ticks/40;j=j+1) $fwrite(fd,"%0d",decoded[j]);
                $fwrite(fd,"\n");
            end
            if (source_edges!==4*(n-1)+1) $fatal(1,"unexpected source pulls %d",source_edges);
        end
        $fclose(fd);
        $fclose(vectors);
        $display("PASS live serializer, %0d frames",shots);
        $finish;
    end
endmodule
`default_nettype wire
