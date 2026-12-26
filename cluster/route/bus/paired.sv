`default_nettype none
// Arbitrary streams enter on each launch or chained HALT. The two
// synchronized input taps need to agree only at tick 31. With HARDENED
// the TX lane also sees arbitrary grant values at ticks 29 and 30.
module paired_formal #(parameter HARDENED=0) (input wire clk,chain,grant,invert,
    input wire [7:0] request,payload,noise,output wire ok,intrusion,filtered);
    localparam RESET=0,ARM=1,EXEC=2,STOP=3;
    reg [1:0] state=RESET;
    reg [8:0] tick=0;
    reg [7:0] byte_in;
    reg asked, allowed, driving, line, first, second, audit;
    wire latch=state==ARM || (state==EXEC && tick==333 && chain);

    // Reference 8N1 cell number and its first and last ticks.
    reg [3:0] symbol;
    reg [8:0] age;
    integer j;
    always @* begin
        symbol=0; age=0;
        for(j=0;j<10;j=j+1) begin
            if(tick>=32+30*j && tick<62+30*j) begin
                symbol=j; age=tick-(32+30*j);
            end
        end
    end
    wire [9:0] frame={1'b1,byte_in,1'b0};
    wire active=allowed && tick>=32 && tick<332;
    always @(posedge clk) begin
        if(state==RESET) begin state<=ARM; tick<=0; end
        else if(latch) begin
            state<=EXEC;
            tick<=0;
            byte_in<=payload;
            asked<=request[0];
            allowed<=0;
            audit<=0;
            driving<=0;
            line<=0;
        end else if(state==EXEC) begin
            if(tick==29) first<=grant;
            if(tick==30) second<=grant;
            if(tick==31) begin
                audit<=grant;
                allowed<=HARDENED ? (first && second) || (first && grant) ||
                                      (second && grant) : grant;
            end
            driving<=active;
            line<=active && frame[symbol];
            if(tick==333) state<=STOP;
            else tick<=tick+1'b1;
        end
    end

    wire [3:0] pin_a={noise[3:1],tick==31 ? grant : noise[0]};
    wire sample_b=tick==31 || (HARDENED && (tick==29 || tick==30));
    wire [3:0] pin_b={noise[7:6],sample_b ? grant^invert : noise[5],noise[4]};
    wire [3:0] oe_a,oe_b,value_a,value_b;
    wire [5:0] pc_a,pc_b;
    wire [15:0] time_a,time_b;
    wire [7:0] shift_a,shift_b,rx;
    wire run_a,done_a,fault_a,retire_a,run_b,done_b,fault_b,retire_b;
    ev_core #(.B(0)) a(.clk(clk),.rst_n(state!=RESET),.start(state==ARM),
        .wr(1'b0),.wr_addr(6'd0),.wr_data(32'd0),.chain(chain),
        .tx(request),.pins(pin_a),.pc(pc_a),.elapsed_out(time_a),.shift_out(shift_a),
        .oe(oe_a),.value(value_a),.rx(rx),.running(run_a),.done(done_a),
        .fault(fault_a),.retire(retire_a));
    ev_core #(.B(1)) b(.clk(clk),.rst_n(state!=RESET),.start(state==ARM),
        .wr(1'b0),.wr_addr(6'd0),.wr_data(32'd0),.chain(chain),
        .tx(payload),.pins(pin_b),.pc(pc_b),.elapsed_out(time_b),.shift_out(shift_b),
        .oe(oe_b),.value(value_b),.running(run_b),.done(done_b),
        .fault(fault_b),.retire(retire_b));

    // Reference state to instruction map for induction. A data STEP
    // rotates once, on entry, while holding the previous LSB on the wire.
    wire [5:0] a_word=tick<6 ? 0 : tick<31 ? 1 : tick<333 ? 2 : 3;
    wire [8:0] a_age=tick<6 ? tick : tick<31 ? tick-6 : tick<333 ? tick-31 : 0;
    wire [5:0] b_word=tick<31 ? 0 : tick==31 ? 1 :
                      !allowed ? (tick<333 ? 2 : 3) :
                      tick<332 ? 4+symbol : tick==332 ? 14 : 15;
    wire [8:0] b_age=tick<31 ? tick : tick==31 ? 0 :
                     !allowed ? (tick<333 ? tick-32 : 0) : age;
    wire [5:0] h_word=tick<29 ? 0 : tick==29 ? 1 :
        tick==30 ? (first ? 5 : 2) :
        tick==31 ? (first!=second ? 19 : first ? 6 : 3) :
        allowed ? (tick<332 ? 7+symbol : tick==332 ? 17 : 18) :
        !first && !second ? (tick<333 ? 3 : 4) : (tick<333 ? 20 : 21);
    wire [8:0] h_age=tick<29 ? tick : tick<=31 || tick==333 ? 0 :
        allowed ? age : !first && !second ? tick-31 : tick-32;
    wire [3:0] sent=!allowed || tick<=62 ? 0 :
                    tick>272 ? 8 : symbol-1+(age!=0);
    wire [15:0] doubled={byte_in,byte_in};
    wire [7:0] rotated=doubled>>sent;
    wire mapping=state!=EXEC || (
        tick<=333 && (tick>=32 || (!allowed && !audit)) &&
        pc_a==a_word && time_a==a_age && shift_a[0]==asked &&
        pc_b==(HARDENED ? h_word : b_word) && time_b==(HARDENED ? h_age : b_age) &&
        shift_b==rotated && rx=={7'd0,audit} && oe_a==(tick>0 && tick<=6) &&
        (!oe_a[0] || value_a[0]==asked) && oe_b==driving &&
        (!driving || value_b[0]==line));
    wire retiring=state==EXEC && tick==333;
    wire status=run_a==(state==EXEC) && run_b==(state==EXEC) &&
        done_a==(state==STOP) && done_b==(state==STOP) && !fault_a && !fault_b &&
        retire_a==retiring && retire_b==retiring;
    wire released=state==EXEC || (oe_a==0 && oe_b==0);
    assign ok=state==RESET || (status && released && mapping);
    assign intrusion=state==EXEC && tick==33 && !allowed && oe_b[0];
    assign filtered=state==EXEC && tick==33 && rx==1 && !oe_b[0];
endmodule
`default_nettype wire
