`timescale 1ns/1ps
`default_nettype none
// Full public-port system. In paired mode no controller reads any
// arbitration result until after all 64 UART opportunities have elapsed.
module bus_tb #(parameter integer PAIRED=1);
    localparam integer N=PAIRED ? 8 : 12;
    localparam [N:1] ALL={N{1'b1}}, TREE=7'h7f, PAIRS=PAIRED ? 8'hf8 : 8'h80;
    localparam [1:0] CLEAR=0,PUSH=1,RUN=2;
    reg clk=0,rst_n=0,status=1,burst=0,corrupt=0,frame=0;
    reg [N:1] req=0;
    reg [1:0] cmd=0;
    reg [7:0] data[1:N];
    wire [7:0] reply[1:N],value[1:N],oe[1:N];
    wire [7:2] link;
    tri1 uart;
    wire sense=corrupt ? 1'b0 : uart;
    wire [3:0] drives;
    // +noise flips at most one of three samples on each final grant
    // link. Both input taps see the same error, after the tree has voted.
    reg [3:0] upset=0;
    reg noisy;
    reg [31:0] rom[0:2*N*65-1];
    reg [35:0] offers[0:383];
    reg [3:0] owners[0:63],grants[0:63];
    reg [7:0] bytes[0:63];
    integer scenario,offset,cycles=0,started,elapsed,index;
    always #5 clk=!clk;
    initial #10000000 $fatal(1,"timeout");

    // External phase distribution. During an autonomous launch the counter
    // advances on HALT, one edge before each new row. No host updates.
    reg [5:0] seed=0, row=0;
    reg [8:0] progress=0;
    always @(posedge clk) begin
        if (!burst) begin row<=seed; progress<=0; end
        else if (progress==333) begin row<=row+1'b1; progress<=0; end
        else progress<=progress+1'b1;
    end
    wire [1:0] phase=scenario<5 ? row[1:0] : !row[0] ? 0 :
                     !row[1] ? 1 : !row[2] ? 2 : 3;

    for (genvar k=1;k<=N;k=k+1) begin : chip
        wire [3:0] pins;
        if (k<=7) begin
            if (k==1) assign pins[0]=0;
            else begin
                localparam integer SIDE=1+(k%2);
                assign link[k]=oe[k][0] ? value[k][0] : 1'bz;
                assign link[k]=oe[k/2][SIDE] ? value[k/2][SIDE] : 1'bz;
                if (k>=4) assign pins[0]=upset[k-4] ? !link[k] : link[k];
                else assign pins[0]=link[k];
                always @(negedge clk)
                    if (rst_n && oe[k][0] && oe[k/2][SIDE]) $fatal(1,"tree contention %d",k);
            end
            if (k<4) begin
                assign pins[2:1]={link[2*k+1],link[2*k]};
                assign pins[3]=k==1 ? phase[1] : phase[0];
            end else if (PAIRED) begin
                assign pins[1]=0;
                assign pins[2]=uart;
                assign pins[3]=pins[0];  // second input tap on leaf P0
                assign uart=oe[k][2] ? value[k][2] : 1'bz;
                assign drives[k-4]=oe[k][2];
                always @(negedge clk)
                    if (rst_n && (oe[k][3] || oe[k][1])) $fatal(1,"unexpected paired drive");
            end else assign pins[3:1]=0;
        end else if (k==8) begin
            assign pins={sense,1'b0,sense,1'b0};
            always @(negedge clk) if (rst_n && oe[k]!==0) $fatal(1,"receiver drove");
        end else begin
            assign pins={3'b0,uart};
            assign uart=oe[k][0] ? value[k][0] : 1'bz;
            assign drives[k-9]=oe[k][0];
        end
        tt_um_easyverify dut(.clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(data[k]),
            .uo_out(reply[k]),.uio_in({req[k],cmd,status,pins}),
            .uio_out(value[k]),.uio_oe(oe[k]));
    end

    task tick;
        begin
            @(negedge clk); cycles=cycles+1;
            if (rst_n) begin
                case(drives)
                    0: if(uart!==1) $fatal(1,"released bus must be high");
                    1,2,4,8: if(!frame) $fatal(1,"out-of-slot drive %h",drives);
                    default: $fatal(1,"UART driver collision or unknown enable %h row %d",drives,row);
                endcase
            end
        end
    endtask
    task command(input [1:0] op,input [N:1] mask);
        integer k;
        begin
            cmd=op; status=1; tick;
            req=mask; repeat(3) tick;
            for(k=1;k<=N;k=k+1)
                if(reply[k][2]!==mask[k] || reply[k][3]!==0)
                    $fatal(1,"command %d node %d status %h",op,k,reply[k]);
            req=0;
            if (op!=RUN) repeat(3) tick;
        end
    endtask
    task load;
        integer lane,k,w,b,base,longest;
        reg [N:1] selected;
        begin
            for(lane=0;lane<=1;lane=lane+1) begin
                longest=0;
                for(k=1;k<=N;k=k+1) begin
                    data[k]=lane ? 8'ha5 : 0;
                    base=65*(lane*N+k-1);
                    if(rom[base]>longest) longest=rom[base];
                end
                command(CLEAR,lane ? PAIRS : ALL);
                for(w=1;w<=longest;w=w+1)
                    for(b=0;b<4;b=b+1) begin
                        for(k=1;k<=N;k=k+1) begin
                            base=65*(lane*N+k-1);
                            selected[k]=w<=rom[base];
                            data[k]=rom[base+w][8*b+:8];
                        end
                        command(PUSH,selected);
                    end
                for(k=1;k<=N;k=k+1)
                    if(reply[k]!==8'h10) $fatal(1,"load node %d status %h",k,reply[k]);
            end
        end
    endtask
    task prepare;
        integer k,r;
        begin
            for(k=1;k<=N;k=k+1) data[k]=8'hb0;
            command(CLEAR,ALL);
            for(r=0;r<64;r=r+1) begin
                for(k=1;k<=N;k=k+1) data[k]=0;
                for(k=0;k<4;k=k+1) data[4+k]=offers[offset+r][k];
                command(PUSH,ALL);
                for(k=0;k<4;k=k+1) data[4+k]=offers[offset+r][4+8*k+:8];
                command(PUSH,PAIRS);
            end
        end
    endtask

    // The monitor derives expected UART cells from the observed driver.
    // An independent offline check decides who should have been granted.
    task observe(input integer r);
        integer t,k,error_code;
        reg [9:0] bits;
        begin
            for(t=PAIRED ? -32 : 0;t<302;t=t+1) begin
                frame=t>=0 && t<300;
                corrupt=scenario==6 && r==13 && t>=270 && t<300;
                // The pad synchronizers consume two clocks. Each two-bit
                // field encodes clean or a change at sample 29, 30 or 31.
                upset=0;
                if(noisy && t>=-5 && t<=-3) for(k=0;k<4;k=k+1) begin
                    error_code=((64*scenario+r)>>(2*k))&3;
                    upset[k]=error_code==t+6;
                end
                tick;
                if(t==0) begin
                    owners[r]=drives;
                    bits=10'h3ff;
                    for(k=0;k<4;k=k+1) if(drives[k])
                        bits={1'b1,offers[offset+r][4+8*k+:8],1'b0};
                end
                if(frame && (drives!==owners[r] || uart!==bits[t/30]))
                    $fatal(1,"wire mismatch row %d tick %d",r,t);
            end
        end
    endtask
    task emit(input integer r);
        $display("ROW %0d %0d %h %h %h %h",scenario,r,grants[r],owners[r],bytes[r],reply[8]);
    endtask
    task autonomous;
        integer k,r,begun;
        begin
            seed=0;
            if(scenario<=5) prepare;
            command(RUN,ALL); begun=cycles; burst=1;
            for(r=0;r<64;r=r+1) observe(r);
            burst=0;
            if(cycles-begun!=21376) $fatal(1,"wrong burst period");
            for(k=1;k<=N;k=k+1) begin
                if(reply[k]!==((scenario==6 && k==8) ? 8'h70 : 8'h50))
                    $fatal(1,"wrong final status node %d %h",k,reply[k]);
                data[k]=8'h80;
            end
            status=0; cmd=0; repeat(3) tick;
            for(k=1;k<=N;k=k+1)
                if(reply[k]!==((scenario==6 && k==8) ? 8'h8d : 8'h40))
                    $fatal(1,"wrong count node %d %h",k,reply[k]);
            cmd=1; repeat(3) tick;
            for(k=4;k<=8;k=k+1) if(reply[k]!==8'h40) $fatal(1,"wrong B count %d",k);
            for(r=0;r<64;r=r+1) begin
                for(k=1;k<=N;k=k+1) data[k]=r;
                cmd=0; repeat(3) tick;
                for(k=0;k<4;k=k+1) begin
                    if(reply[k+4][7:1]!==0) $fatal(1,"nonbinary grant");
                    grants[r][k]=reply[k+4][0];
                end
                bytes[r]=reply[8]; cmd=1; repeat(3) tick;
                emit(r);
            end
        end
    endtask

    task separate;
        integer k,r;
        reg [N:1] mask;
        begin
            for(r=0;r<64;r=r+1) begin
                seed=r;
                for(k=1;k<=N;k=k+1) data[k]=0;
                for(k=0;k<4;k=k+1) begin
                    data[4+k]=offers[offset+r][k];
                    data[9+k]=offers[offset+r][4+8*k+:8];
                end
                command(RUN,TREE); repeat(33) tick;
                for(k=1;k<=7;k=k+1) if(reply[k]!==8'h50) $fatal(1,"grant status");
                status=0; cmd=0; tick;
                mask=8'h80;
                for(k=0;k<4;k=k+1) begin
                    if(reply[k+4][7:1]!==0) $fatal(1,"nonbinary grant");
                    grants[r][k]=reply[k+4][0];
                    mask[9+k]=reply[k+4][0];  // local leaf RX, no winner computation
                end
                command(RUN,mask); observe(r);
                for(k=8;k<=N;k=k+1)
                    if(mask[k] && reply[k]!==8'h50) $fatal(1,"serial status");
                status=0; cmd=0; tick; bytes[r]=reply[8];
                cmd=1; tick; emit(r);
            end
        end
    endtask
    initial begin
        noisy=$test$plusargs("noise");
        if(noisy && !PAIRED) $fatal(1,"noise requires paired mode");
        $readmemh("images.hex",rom);
        $readmemh("offers.hex",offers);
        repeat(4) tick; rst_n=1; tick;
        started=cycles; load;
        $display("BOOT %0d",cycles-started);
        for(scenario=0;scenario<(noisy?4:PAIRED?8:6);scenario=scenario+1) begin
            if(!$test$plusargs("quick") || scenario==0 || scenario>=5) begin
                offset=scenario<5 ? scenario*64 : 320; started=cycles;
                if(PAIRED) autonomous; else separate;
                elapsed=cycles-started;
                $display("CYCLES %0d %0d",scenario,elapsed);
            end
        end
        $display("PASS actual UART and tree pins");
        $finish;
    end
endmodule
`default_nettype wire
