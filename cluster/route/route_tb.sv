`timescale 1ns/1ps
`default_nettype none
// Only public Tiny Tapeout ports. Node k's P1 and P2 are linked to P0 of
// nodes 2*k and 2*k+1. An external phase counter supplies P3 by height.
module route_tb #(parameter integer DEPTH=2);
    localparam integer L=1<<DEPTH, N=2*L-1, PERIOD=16*DEPTH+1;
    localparam [1:0] CLEAR=0, PUSH=1, RUN=2;
    localparam [N:1] ALL={N{1'b1}};
    reg clk=0, rst_n=0, status=1;
    reg [1:0] cmd=0;
    reg [N:1] req=0;
    reg [7:0] data[1:N];
    wire [7:0] out[1:N], value[1:N], oe[1:N];
    wire [N:2] link;
    reg [DEPTH-1:0] intended_phase=0;
    integer op, fault, lag, skew, rows, first, batches, fd, trace;
    wire arb=op==1;
    integer height[1:N];
    reg [31:0] image[0:65*(DEPTH+1)-1];
    reg [L-1:0] traffic[0:63];
    reg summary[0:63][1:N], returned[0:63][1:N];
`ifdef SENSORS
    // Drive the actual generated counter and reservation decoder. The
    // literal sequence below is an oracle only. It never drives a pin.
    reg advance_phase=0;
    integer held_row=0;
    wire [31:0] calendar_row;
    wire [DEPTH-1:0] phase_bits;
    ev_priority controller(.clk(clk),.rst_n(rst_n),.commit(advance_phase),
                           .row(calendar_row),.phase(phase_bits));
    function automatic integer priority_at(input integer r);
        case(r%8)
            0,2,4,6: priority_at=0;
            1,5: priority_at=1;
            3: priority_at=2;
            7: priority_at=3;
        endcase
    endfunction
`else
    wire [DEPTH-1:0] phase_bits=intended_phase;
    function automatic integer priority_at(input integer r);
        priority_at=fault==1 ? 0 : r%L;
    endfunction
`endif
    always #5 clk=!clk;
    initial #10000000 $fatal(1,"timeout");

    for (genvar k=1; k<=N; k=k+1) begin : node
        wire [3:0] pins;
        if (k==1) assign pins[0]=1'bx;
        else begin
            localparam integer SIDE=1+k%2;
            assign link[k]=oe[k][0] ? value[k][0] : 1'bz;
            assign link[k]=oe[k/2][SIDE] ? value[k/2][SIDE] : 1'bz;
            // Negative control. Invert only one receiver's incoming grant.
            wire invert=fault==2 && k==L+1 && oe[k/2][SIDE];
            assign pins[0]=invert ? !link[k] : link[k];
            always @(negedge clk)
                if (rst_n && oe[k][0] && oe[k/2][SIDE]) $fatal(1,"contention %d",k);
        end
        if (k<L) begin
            localparam integer H=DEPTH+1-$clog2(k+1);
            assign pins[2:1]={link[2*k+1],link[2*k]};
            assign pins[3]=arb ? phase_bits[H-1] : 1'bx;
        end else assign pins[3:1]=3'bxxx;

        // The normal drive-to-read delay is three clocks. Add zero to
        // two more at each receiving chip, including the phase input.
        reg [3:0] d1, d2;
        always @(posedge clk) begin d1<=pins; d2<=d1; end
        wire [1:0] extra=lag==3 ? k%3 : lag;
        wire [3:0] arrived=extra==0 ? pins : extra==1 ? d1 : d2;
        tt_um_easyverify chip(.clk(clk),.rst_n(rst_n),.ena(1'b1),
            .ui_in(data[k]),.uo_out(out[k]),.uio_in({req[k],cmd,status,arrived}),
            .uio_out(value[k]),.uio_oe(oe[k]));
    end

    task tick;
        begin
            @(negedge clk);
`ifdef SENSORS
            if(rst_n && (calendar_row!==held_row || phase_bits!==priority_at(held_row)))
                $fatal(1,"calendar moved during refill or readback at row %d",held_row);
`endif
        end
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
                height[i]=i==1 ? DEPTH : height[i/2]-1;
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

    // Flat, interval-based oracle for every wire. No recursive evaluation
    // of the compiler's local gates. The JS scorer checks the actual leaf RX
    // separately against the intended (possibly different) phase sequence.
    function automatic fold(input [L-1:0] bits, input integer width);
        reg [L-1:0] mask;
        begin
            mask=(1<<width)-1;
            case(op)
                0: fold=^(bits&mask);                   // XOR
                1,2: fold=|(bits&mask);                 // Grant summary, OR
                3: fold=(bits&mask)==mask;              // AND
                4: fold=^(bits&mask) ^ !width[0];       // XNOR
            endcase
        end
    endfunction
    task refill;
        integer i,r,winner,rank,offset,width,phase;
        begin
            for(i=1;i<=N;i=i+1) data[i]=8'hb0;
            command(CLEAR,ALL);
            for(r=0;r<rows;r=r+1) begin
                if($fscanf(fd,"%h",traffic[r])!=1) $fatal(1,"missing traffic");
                phase=priority_at(first+r);
                // With a maximum-delay wire and the one-tick late control,
                // only height 1 sees the previous LSB of the phase.
                if(fault==3 && r!=0) phase=phase^1;
                winner=-1; rank=L;
                for(i=0;i<L;i=i+1) if(traffic[r][i] && (i^phase)<rank) begin
                    winner=i; rank=i^phase;
                end
                for(i=1;i<=N;i=i+1) begin
                    width=1<<height[i];
                    offset=i*width-L;
                    summary[r][i]=fold(traffic[r]>>offset,width);
                    returned[r][i]=arb ? winner>=offset && winner<offset+width :
                                         fold(traffic[r],offset);
                    data[i]=197*i+73*(first+r);
                    if(i>=L) data[i][0]=traffic[r][i-L];
                end
                command(PUSH,ALL);
            end
        end
    endtask

    task monitor(input integer i,input integer t);
        integer r,phase,up,down;
        reg [7:0] enable,driven;
        begin
            if(out[i][7:3] !== (t< -1 ? 5'b00010 : t<PERIOD*rows-1 ? 5'b10010 : 5'b01010))
                $fatal(1,"status node %d tick %d: %h",i,t,out[i]);
            enable=0; driven=0;
            r=t/PERIOD; phase=t%PERIOD;
            up=8*height[i]; down=PERIOD-1-up;
            if(t>=0 && r<rows) begin
                if(i>1 && phase>=up && phase<up+6) begin
                    enable=1; driven=summary[r][i];
                end
                if(i<L && phase>=down && phase<down+6) begin
                    enable=6; driven={5'b0,returned[r][2*i+1],returned[r][2*i],1'b0};
                end
            end
            if(oe[i]!==enable || (value[i]&enable)!==driven)
                $fatal(1,"node %d row %d tick %d wanted %h/%h got %h/%h",
                       i,first+r,t,enable,driven,oe[i],value[i]);
        end
    endtask

    task execute;
        integer i,t,r,advance,current;
        integer start[1:N];
        reg [L-1:0] rx;
        begin
            for(i=1;i<=N;i=i+1) begin
                data[i]=8'hf0;
                // Adjacent launch times may differ by one. The last two
                // classes accumulate that skew all the way to the root.
                case(skew)
                    0: start[i]=0;
                    1,2: start[i]=(height[i]+skew)%2;
                    3: start[i]=i%2;
                    4: start[i]=height[i];
                    5: start[i]=DEPTH-height[i];
                endcase
            end
            // A phase update is due DEPTH-1 clocks before the root's row.
            // Fault 3 moves the update one tick beyond this boundary.
            advance=DEPTH-1-start[1]-(fault==3);
            intended_phase=priority_at(first);
            cmd=RUN; status=1;
            for(t=-4;t<PERIOD*rows+DEPTH;t=t+1) begin
                @(negedge clk);
                // External counter advances once per row, including after
                // burst boundaries. Fault 1 deliberately freezes this input.
                current=first+(t+advance)/PERIOD;
`ifdef SENSORS
                if(calendar_row!==current || phase_bits!==priority_at(current))
                    $fatal(1,"bad calendar at row %d, got %d on row %d",current,phase_bits,calendar_row);
                advance_phase=(t+advance+1)%PERIOD==0 && t+advance+1>0 &&
                              t+advance+1<=PERIOD*rows;
`else
                if((t+advance)%PERIOD==0 && t+advance>0 && t+advance<PERIOD*rows)
                    intended_phase=priority_at(current);
`endif
                for(i=1;i<=N;i=i+1) begin
                    req[i]=t>=start[i]-4 && t<start[i]-1;
                    if(out[i][2] !== (t>=start[i]-1 && t<start[i]+2))
                        $fatal(1,"RUN echo at node %d tick %d",i,t);
                    monitor(i,t-start[i]);
                end
            end
`ifdef SENSORS
            held_row=first+rows;
`endif
            status=0; cmd=0;
            for(i=1;i<=N;i=i+1) data[i]=8'h80;
            repeat(3) tick;
            for(i=1;i<=N;i=i+1)
                if(out[i]!==rows[7:0]) $fatal(1,"node %d count %h",i,out[i]);
            for(r=0;r<rows;r=r+1) begin
                for(i=1;i<=N;i=i+1) data[i]=r;
                repeat(3) tick;
                for(i=L;i<=N;i=i+1) begin
                    if(out[i]!==0 && out[i]!==1) $fatal(1,"nonbinary RX %d %h",i,out[i]);
                    rx[i-L]=out[i][0];
                end
                $fdisplay(trace,"%d %h %h",first+r,traffic[r],rx);
            end
            // After a shorter refill, the first stale row must be hidden.
            for(i=1;i<=N;i=i+1) data[i]=rows;
            repeat(3) tick;
            for(i=L;i<=N;i=i+1) if(out[i]!==0) $fatal(1,"stale row at %d",i);
        end
    endtask

    initial begin
        if(!$value$plusargs("op=%d",op) || !$value$plusargs("fault=%d",fault))
            $fatal(1,"missing scenario");
        $readmemh("images.hex",image);
        fd=$fopen("traffic.txt","r"); trace=$fopen("rx.txt","w");
        if(!fd || !trace) $fatal(1,"file open");
        lag=0; first=0; batches=0;
        repeat(4) tick; rst_n=1; tick;
        boot;
        while($fscanf(fd,"%d %d %d",rows,skew,lag)==3) begin
            if(rows<1 || rows>64) $fatal(1,"bad number of rows");
            repeat((first*7)%19) tick;
            refill;
            execute;
            first=first+rows; batches=batches+1;
        end
        $fclose(fd); $fclose(trace);
        $display("PASS transport %0d chips %0d batches %0d rows",N,batches,first);
        $finish;
    end
endmodule
`default_nettype wire
