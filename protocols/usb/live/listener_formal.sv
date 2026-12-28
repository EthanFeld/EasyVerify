`default_nettype none
// Receiver refinement for an arbitrary length, correctly stuffed NRZI
// stream. Work at the synchronized pins. The first K is found by WAIT.
// A decoded slot starts 21 clocks later. The last two clocks of each
// decoded slot sample the following physical cell, centered on its rails.
// Only the two sample clocks constrain D+/D-. P3 is the valid loopback.
module listener_formal(input wire clk, input wire [3:0] noise,
    input wire [7:0] tx, output wire ok, output wire stuffed, finished);
    localparam RESET=0, ARM=1, SEARCH=2, FIRST=3, SLOT=4, EOP=5, STOP=6, FAILED=7;
    localparam K=2'd1, J=2'd2;
    reg [2:0] state=RESET, ones=0;
    reg [10:0] tick=0;
    reg [1:0] line=K, pending=K;
    reg gap=0;
    reg [3:0] exp_value,exp_oe;

    // At tick 38, choose any next data bit or end. A sixth one forces
    // a transition, even when the next requested action would be end.
    wire force_zero=ones==6;
    wire [1:0] following=force_zero ? line^3 :
        !noise[1] ? 0 : noise[0] ? line : line^3;
    wire [1:0] rails=state==FIRST && tick>=19 ? K :
        state==SLOT && tick==38 ? following :
        state==SLOT && tick==39 ? pending :
        state==EOP && (tick==38 || tick==39) ? 0 :
        state==EOP && (tick==78 || tick==79) ? J : noise[1:0];
    wire [3:0] pins={state==SLOT && gap && tick==37 ? 1'b0 : noise[3],noise[2],rails};

    always @(posedge clk) begin
        case (state)
            RESET: begin
                state<=ARM;
                exp_oe<=0;
                exp_value<=0;
                tick<=0;
            end
            ARM: begin
                state<=SEARCH;
                exp_oe<=0;
                exp_value<=0;
                tick<=0;
            end
            SEARCH: begin
                if (rails[0]) begin state<=FIRST; tick<=1; end
                else if (tick==2047) state<=FAILED;
                else tick<=tick+1'b1;
            end
            FIRST: begin
                if (tick==20) begin
                    state<=SLOT;
                    tick<=0;
                    line<=K;
                    ones<=0;
                    gap<=0;
                end else tick<=tick+1'b1;
            end
            SLOT: begin
                exp_oe<=12;
                exp_value<=gap ? 0 : ones==0 ? 8 : 12;
                if (tick==38) pending<=following;
                if (tick==39) begin
                    tick<=0;
                    if (pending==0) state<=EOP;
                    else begin
                        gap<=force_zero;
                        ones<=pending==line ? ones+1'b1 : 0;
                        line<=pending;
                    end
                end else tick<=tick+1'b1;
            end
            EOP: begin
                exp_oe<=0;
                exp_value<=0;
                if (tick==80) state<=STOP;
                else tick<=tick+1'b1;
            end
        endcase
    end

    wire [3:0] oe,value;
    wire [5:0] pc;
    wire [15:0] elapsed;
    wire running,done,fault;
    ev_core core(.clk(clk),.rst_n(state!=RESET),.wr(1'b0),.wr_addr(6'd0),
        .wr_data(32'd0),.start(state==ARM),.chain(1'b0),.tx(tx),.pins(pins),
        .oe(oe),.value(value),.pc(pc),.running(running),.done(done),
        .fault(fault),.progress(elapsed));

    // A gap has a shortened STEP, then the old zero-run checking tail.
    // At tick 39, a rail change and the first SE0 share a branch target.
    wire [5:0] base=(line==K ? 4 : 28)+3*ones;
    wire [5:0] gap_pc=(line==K ? 49 : 25)+(tick==37);
    wire [5:0] slot_pc=gap && tick<38 ? gap_pc :
        tick<38 ? base : tick==38 ? base+1 :
        force_zero || pending==line ? base+2 : line==K ? 27 : 3;
    wire [10:0] slot_age=tick<37 || (!gap && tick==37) ? tick : 0;
    wire [5:0] end_pc=tick<38 ? 51 : tick==38 ? 52 : tick==39 ? 53 :
        tick<78 ? 54 : tick==78 ? 55 : tick==79 ? 56 : 57;
    wire [10:0] end_age=tick<38 ? tick : tick>=40 && tick<78 ? tick-40 : 0;
    wire boundary=state==ARM ? (pc==0 && elapsed==0) :
        state==SEARCH ? (pc==0 && elapsed==tick) :
        state==FIRST ? (tick>=1 && tick<=20 && pc==(tick==20 ? 3 : tick==19 ? 2 : 1) &&
                        elapsed==(tick>=19 ? 0 : tick-1)) :
        state==SLOT ? (tick<40 && ones<=6 && (!gap || ones==0) &&
            (line==K || line==J) && pc==slot_pc && elapsed==slot_age &&
            (tick!=39 || (pending!=3 && (!force_zero || pending==(line^3))))) :
        state==EOP ? (tick<=80 && pc==end_pc && elapsed==end_age) :
        state==STOP || state==FAILED;
    wire latches=state==SLOT ? (tick==0 || (exp_oe==12 && exp_value==(gap ? 0 : ones==0 ? 8 : 12))) :
        (state==EOP && tick==0) || (exp_oe==0 && exp_value==0);
    assign ok=state==RESET || (latches && boundary && oe==exp_oe && value==exp_value &&
        running==(state==SEARCH || state==FIRST || state==SLOT || state==EOP) &&
        done==(state==STOP || state==FAILED) && fault==(state==FAILED));
    assign stuffed=state==SLOT && gap && tick==39 && oe==12 && value==0;
    assign finished=state==STOP && done && !fault;
endmodule
`default_nettype wire
