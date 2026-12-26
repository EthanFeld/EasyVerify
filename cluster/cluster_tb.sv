`timescale 1ns/1ps
`default_nettype none
// Complete TT wrappers, no hierarchical reads. Node 1 is the root. Node i's
// P1 and P2 share resolved bidirectional nets with P0 of nodes 2*i and 2*i+1.
module cluster_tb #(parameter integer DEPTH=2);
    localparam integer LEAVES=1<<DEPTH, N=2*LEAVES-1, PERIOD=16*DEPTH+1;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    localparam [N:1] ALL={N{1'b1}};
    reg clk=0, rst_n=0, status=1;
    reg [1:0] cmd=0;
    reg [N:1] req=0;
    reg [7:0] data[1:N];
    wire [7:0] out[1:N], value[1:N], oe[1:N];
    wire [N:2] link;
    integer op, rows, delay_clocks;
    integer height[1:N];
    reg [31:0] image[0:65*(DEPTH+1)-1];
    reg expected[0:63][1:N];
    always #5 clk=!clk;
    initial #1000000 $fatal(1,"timeout");

    for (genvar k=1; k<=N; k=k+1) begin : node
        wire [3:0] pins;
        assign pins[3]=1'bx;
        if (k==1) assign pins[0]=1'bx;
        else begin
            localparam integer SIDE=1+(k%2);
            assign link[k]=oe[k][0] ? value[k][0] : 1'bz;
            assign link[k]=oe[k/2][SIDE] ? value[k/2][SIDE] : 1'bz;
            assign pins[0]=link[k];
            always @(negedge clk)
                if (rst_n && oe[k][0] && oe[k/2][SIDE]) $fatal(1,"contention on link %d",k);
        end
        if (k<LEAVES) assign pins[2:1]={link[2*k+1],link[2*k]};
        else assign pins[2:1]=2'bxx;

        // Direction-independent propagation delay before the two input
        // registers. A drive at t first affects an instruction at t+3+delay.
        reg [3:0] d1, d2;
        always @(posedge clk) begin d1<=pins; d2<=d1; end
        wire [3:0] arrived=delay_clocks==0 ? pins : delay_clocks==1 ? d1 : d2;
        tt_um_easyverify dut(
          .clk(clk),.rst_n(rst_n),.ena(1'b1),.ui_in(data[k]),.uo_out(out[k]),
          .uio_in({req[k],cmd,status,arrived}),.uio_out(value[k]),.uio_oe(oe[k]));
    end

    task tick;
        begin @(negedge clk); end
    endtask
    task command(input [1:0] opcode, input [N:1] mask);
        integer i;
        begin
            cmd=opcode; status=1; tick;
            req=mask; repeat(3) tick;
            for (i=1;i<=N;i=i+1)
                if (out[i][2]!==mask[i] || out[i][3]!==0 || oe[i]!==0)
                    $fatal(1,"host command %d node %d status %h",opcode,i,out[i]);
            req=0; repeat(3) tick;
            for (i=1;i<=N;i=i+1)
                if (out[i][2]!==0) $fatal(1,"stuck echo node %d",i);
        end
    endtask

    task load;
        integer i,r,w,b,base,longest,pattern;
        reg [N:1] mask;
        begin
            longest=0;
            for (i=1;i<=N;i=i+1) begin
                height[i]=i==1 ? DEPTH : height[i/2]-1;
                if (image[65*height[i]]>longest) longest=image[65*height[i]];
                data[i]=0;
            end
            command(CLEAR,ALL);
            for (w=1;w<=longest;w=w+1)
                for (b=0;b<4;b=b+1) begin
                    for (i=1;i<=N;i=i+1) begin
                        base=65*height[i];
                        mask[i]=w<=image[base];
                        data[i]=image[base+w][8*b+:8];
                    end
                    command(PUSH,mask);
                end
            for (i=1;i<=N;i=i+1) begin
                if (out[i]!==8'h10) $fatal(1,"unready image at %d",i);
                data[i]=8'hb0;
            end
            command(CLEAR,ALL);
            for (r=0;r<rows;r=r+1) begin
                // Depth 2 exhausts all sixteen inputs. Depth 3 includes
                // all-zero, all-one, one-hot, one-cold and mixed vectors.
                if (rows==1) pattern=op==1 ? 3 : 1;
                else if (LEAVES==4) pattern=r;
                else if (r<2) pattern=-r;
                else if (r<10) pattern=1<<(r-2);
                else if (r<18) pattern=~(1<<(r-10));
                else if (op==3 && r==18) pattern=8'h0f; // whole second group absent
                else if (op==3 && r==19) pattern=8'hf0; // whole first group absent
                else if (op==3 && r==20) pattern=8'h11; // one ready per group
                else if (op==3 && r==21) pattern=8'h81;
                else pattern=r*109+27;
                for (i=N;i>=1;i=i-1) begin
                    data[i]=197*i+73*r;
                    if (i>=LEAVES) begin
                        data[i][0]=pattern[i-LEAVES];
                        expected[r][i]=data[i][0];
                    end else case(op)
                        0: expected[r][i]=expected[r][2*i]^expected[r][2*i+1];
                        1: expected[r][i]=expected[r][2*i]&expected[r][2*i+1];
                        2: expected[r][i]=expected[r][2*i]|expected[r][2*i+1];
                        // Independent group oracle at the root. A non-root
                        // link carries availability in its own subtree.
                        3: expected[r][i]=i==1 ? (|pattern[3:0]) && (|pattern[7:4]) :
                                                    expected[r][2*i]|expected[r][2*i+1];
                    endcase
                end
                command(PUSH,ALL);
            end
        end
    endtask

    task monitor(input integer i, input integer t);
        integer r, phase, up, down;
        reg [7:0] enable, driven;
        begin
            if (out[i][7:3] !== (t<PERIOD*rows-1 ? 5'b10010 : 5'b01010))
                $fatal(1,"wrong status at node %d tick %d: %h",i,t,out[i]);
            enable=0; driven=0;
            r=t/PERIOD; phase=t%PERIOD;
            up=8*height[i]; down=PERIOD-1-up;
            if (t>=0 && r<rows) begin
                if (i>1 && phase>=up && phase<up+6) begin
                    enable=1; driven=expected[r][i];
                end
                if (i<LEAVES && phase>=down && phase<down+6) begin
                    enable=6; driven=expected[r][1] ? 6 : 0;
                end
            end
            if (oe[i]!==enable || (value[i]&enable)!==driven)
                $fatal(1,"node %d tick %d expected OE/value %h/%h got %h/%h",
                       i,t,enable,driven,oe[i],value[i]);
        end
    endtask

    task exercise(input integer skew, input integer lag);
        integer i,t,r;
        reg [N:1] early;
        begin
            delay_clocks=lag;
            for (i=1;i<=N;i=i+1) begin
                data[i]=8'hf0;
                early[i]=skew==0 || ((height[i]+skew)%2==0);
            end
            cmd=RUN; status=1; tick;
            req=early; tick; req=ALL; repeat(2) tick;
            for (i=1;i<=N;i=i+1)
                if(out[i][2]!==early[i]) $fatal(1,"wrong launch edge at node %d",i);
            for (t=0;t<=PERIOD*rows;t=t+1) begin
                tick;
                for (i=1;i<=N;i=i+1) begin
                    if (t==0 && out[i][2]!==1) $fatal(1,"RUN unacknowledged");
                    monitor(i,t-(early[i] ? 0 : 1));
                end
                req=0;
            end
            status=0; cmd=0;
            for(i=1;i<=N;i=i+1) data[i]=8'h80;
            repeat(3) tick;
            for(i=1;i<=N;i=i+1)
                if (out[i]!==rows[7:0]) $fatal(1,"node %d count %h",i,out[i]);
            for(r=rows-1;r>=0;r=r-1) begin
                for(i=1;i<=N;i=i+1) data[i]=r;
                repeat(3) tick;
                for(i=LEAVES;i<=N;i=i+1)
                    if (out[i]!=={7'b0,expected[r][1]})
                        $fatal(1,"node %d row %d wanted %b got %h",i,r,expected[r][1],out[i]);
            end
        end
    endtask

    initial begin
        if (!$value$plusargs("op=%d",op) || !$value$plusargs("rows=%d",rows))
            $fatal(1,"missing operation or batch size");
        if (op<0 || op>3 || (op==3 && DEPTH!=3) || rows<1 || rows>64)
            $fatal(1,"unsupported topology or batch size");
        $readmemh("images.hex",image);
        delay_clocks=0;
        repeat(4) tick; rst_n=1; tick;
        load;
        exercise(0,0);
        exercise(0,1);
        exercise(1,0);
        exercise(2,0);
        exercise(1,2);
        exercise(2,2);
        $display("PASS cluster %0d chips, %0d rows, 6 launch/delay combinations",N,rows);
        $finish;
    end
endmodule
`default_nettype wire
