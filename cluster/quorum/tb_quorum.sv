`timescale 1ns/1ps
`default_nettype none
// Nodes 1..S-1 form the binary agreement tree. Nodes S..2S-1 are
// coordinators. Nodes 2S..5S-1 are the three replicas of each shard.
module tb_quorum #(parameter integer DEPTH=1, PERIOD=0);
    localparam integer S=1<<DEPTH, R=3*S, N=5*S-1, H=DEPTH+1;
    localparam [N:1] ALL={N{1'b1}};
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    reg clk=0, rst_n=0, status=1;
    reg [1:0] cmd=0;
    reg [N:1] req=0;
    reg [7:0] data[1:N];
    wire [7:0] out[1:N], value[1:N], oe[1:N];
    wire [N:2] link;
    reg [31:0] image[0:65*(H+1)-1];
    reg [R-1:0] traffic[0:4095];
    integer batches, batch, fault, trace, profile;
    integer height[1:N];
    always #5 clk=!clk;
    initial #10000000 $fatal(1,"timeout");

    for (genvar k=1; k<=N; k=k+1) begin : node
        wire [3:0] pins;
        if (k==1) assign pins[0]=1'bx;
        else begin
            localparam integer PARENT=k<2*S ? k/2 : S+(k-2*S)/3;
            localparam integer SIDE=k<2*S ? 1+k%2 : 1+(k-2*S)%3;
            assign link[k]=oe[k][0] ? value[k][0] : 1'bz;
            assign link[k]=oe[PARENT][SIDE] ? value[PARENT][SIDE] : 1'bz;
            // Negative control only. Corrupt the return to the last leaf.
            assign pins[0]=fault && k==N && oe[PARENT][SIDE] ? !link[k] : link[k];
            always @(negedge clk)
                if (rst_n && oe[k][0] && oe[PARENT][SIDE]) $fatal(1,"contention %d",k);
        end
        if (k<S) assign pins[3:1]={1'bx,link[2*k+1],link[2*k]};
        else if (k<2*S) begin
            localparam integer C=2*S+3*(k-S);
            assign pins[3:1]={link[C+2],link[C+1],link[C]};
        end else assign pins[3:1]=3'bxxx;

        // The wrapper's registered drive and two synchronizers give a
        // three-tick minimum. Delay each receiving pin by up to two more.
        reg [3:0] d1,d2;
        always @(posedge clk) begin d1<=pins; d2<=d1; end
        wire [3:0] arrived;
        for (genvar p=0; p<4; p=p+1) begin : delay
            wire [1:0] extra=profile==5 ? (k+p)%3 : profile==2 || profile==4 ? 2 : 0;
            assign arrived[p]=extra==0 ? pins[p] : extra==1 ? d1[p] : d2[p];
        end
        tt_um_easyverify chip(.clk(clk),.rst_n(rst_n),.ena(1'b1),
            .ui_in(data[k]),.uo_out(out[k]),.uio_in({req[k],cmd,status,arrived}),
            .uio_out(value[k]),.uio_oe(oe[k]));
    end

    task tick;
        begin @(negedge clk); end
    endtask
    task command(input [1:0] opcode, input [N:1] mask);
        integer i;
        begin
            cmd=opcode; status=1; tick;
            req=mask; repeat(3) tick;
            for(i=1;i<=N;i=i+1)
                if(out[i][2]!==mask[i] || out[i][3]!==0 || oe[i]!==0)
                    $fatal(1,"command %d node %d status %h",opcode,i,out[i]);
            req=0; repeat(3) tick;
            for(i=1;i<=N;i=i+1)
                if(out[i][2]!==0) $fatal(1,"stuck echo node %d",i);
        end
    endtask

    task boot;
        integer i,w,b,base,longest;
        reg [N:1] mask;
        begin
            longest=0;
            for(i=1;i<=N;i=i+1) begin
                height[i]=i==1 ? H : i<2*S ? height[i/2]-1 : 0;
                if(image[65*height[i]]>longest) longest=image[65*height[i]];
                data[i]=0;
            end
            command(CLEAR,ALL);
            for(w=1;w<=longest;w=w+1)
                for(b=0;b<4;b=b+1) begin
                    for(i=1;i<=N;i=i+1) begin
                        base=65*height[i];
                        mask[i]=w<=image[base];
                        data[i]=image[base+w][8*b+:8];
                    end
                    command(PUSH,mask);
                end
            for(i=1;i<=N;i=i+1)
                if(out[i]!==8'h10) $fatal(1,"unready node %d",i);
        end
    endtask

    task refill;
        integer i,r;
        begin
            for(i=1;i<=N;i=i+1) data[i]=8'hb0;
            command(CLEAR,ALL);
            for(r=0;r<64;r=r+1) begin
                for(i=1;i<=N;i=i+1) begin
                    data[i]=197*i+73*r;
                    if(i>=2*S) data[i][0]=traffic[64*batch+r][i-2*S];
                end
                command(PUSH,ALL);
            end
        end
    endtask

    task execute;
        integer i,t,r,localtick;
        integer start[1:N];
        reg [R-1:0] rx;
        begin
            for(i=1;i<=N;i=i+1) begin
                data[i]=8'hf0;
                case(profile)
                    0: start[i]=0;
                    1,2: start[i]=height[i];
                    3,4: start[i]=H-height[i];
                    5: start[i]=i%2;
                endcase
            end
            cmd=RUN; status=1;
            for(t=-4;t<PERIOD*64+H;t=t+1) begin
                tick;
                for(i=1;i<=N;i=i+1) begin
                    localtick=t-start[i];
                    req[i]=localtick>=-4 && localtick< -1;
                    if(out[i][2] !== (localtick>=-1 && localtick<2))
                        $fatal(1,"RUN echo at node %d tick %d",i,t);
                    if(out[i][7:3] !== (localtick< -1 ? 5'b00010 :
                                        localtick<PERIOD*64-1 ? 5'b10010 : 5'b01010))
                        $fatal(1,"status node %d tick %d: %h",i,t,out[i]);
                    if((^oe[i])===1'bx || (^(oe[i]&value[i]))===1'bx ||
                       (oe[i]!=0 && !(i!=1 && oe[i]==1) &&
                         !(i<S && oe[i]==6) && !(i>=S && i<2*S && oe[i]==14)))
                        $fatal(1,"invalid drive at node %d tick %d",i,t);
                    if(localtick>=0 && localtick%PERIOD==PERIOD-1 && oe[i]!==0)
                        $fatal(1,"pads driven at row boundary node %d tick %d",i,t);
                end
            end
            status=0; cmd=0;
            for(i=1;i<=N;i=i+1) data[i]=8'h80;
            repeat(3) tick;
            for(i=1;i<=N;i=i+1)
                if(out[i]!==8'd64) $fatal(1,"node %d count %h",i,out[i]);
            for(r=0;r<64;r=r+1) begin
                for(i=1;i<=N;i=i+1) data[i]=r;
                repeat(3) tick;
                for(i=2*S;i<=N;i=i+1) begin
                    if(out[i]!==0 && out[i]!==1) $fatal(1,"nonbinary RX %d %h",i,out[i]);
                    rx[i-2*S]=out[i][0];
                end
                $fdisplay(trace,"%h",rx);
            end
        end
    endtask

    initial begin
        if(!$value$plusargs("batches=%d",batches) || !$value$plusargs("fault=%d",fault) ||
           PERIOD<1 || batches<1 || batches>64) $fatal(1,"invalid parameters");
        $readmemh("images.hex",image);
        if(fault) begin
            $readmemh("traffic1.hex",traffic,0,batches*64-1);
            trace=$fopen("rx1.hex","w");
        end else begin
            $readmemh("traffic0.hex",traffic,0,batches*64-1);
            trace=$fopen("rx0.hex","w");
        end
        if(!trace) $fatal(1,"trace file");
        profile=0;
        repeat(4) tick; rst_n=1; tick;
        boot;
        for(batch=0;batch<batches;batch=batch+1) begin
            profile=DEPTH==1 ? batch%6 : (batch+5)%6;
            refill;
            execute;
        end
        $fclose(trace);
        $display("PASS transport %0d chips %0d bursts",N,batches);
        $finish;
    end
endmodule
`default_nettype wire
