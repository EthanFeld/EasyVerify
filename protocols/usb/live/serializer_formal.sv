`default_nettype none
// Clock-by-clock reference for an arbitrary valid/data stream. It can
// continue forever. Only the two sampling ticks constrain output behavior.
module serializer_formal(input wire clk, input wire [3:0] noise,
    input wire [7:0] tx, output wire ok, output wire stuffed, finished);
    localparam RESET=0, ARM=1, FIRST=2, SEND=3, ENDING=4, STOP=5, FAILED=6;
    reg [2:0] state=RESET, ones=0;
    reg [6:0] tick=0;
    reg [1:0] line=1;
    reg valid;
    reg [3:0] exp_value, exp_oe;
    wire stuffer = state==SEND && ones==6;
    wire request = !stuffer && tick<19;
    wire bad_first = state==FIRST &&
        ((tick==18 && !noise[2]) || (tick==39 && noise[2]));
    always @(posedge clk) begin
        case (state)
            RESET: begin
                state<=ARM;
                exp_oe<=0;
                exp_value<=0;
                tick<=0;
            end
            ARM: begin
                state<=FIRST;
                tick<=0;
                exp_oe<=0;
                exp_value<=0;
            end
            FIRST,SEND: begin
                exp_value<={request,1'b0,state==FIRST ? 2'b00 : line};
                exp_oe<=state==FIRST ? 8 : 11;
                if (tick==18) valid<=noise[2];
                if (bad_first) begin
                    exp_value<=0;
                    exp_oe<=0;
                    state<=FAILED;
                end else if (tick==39) begin
                    tick<=0;
                    if (state==FIRST) begin
                        state<=SEND;
                        ones<=0;
                        line<=1;
                    end else if (!stuffer && !valid) state<=ENDING;
                    else if (stuffer || !noise[2]) begin
                        ones<=0;
                        line<=line^3;
                    end else ones<=ones+1'b1;
                end else tick<=tick+1'b1;
            end
            ENDING: begin
                exp_oe<=tick<120 ? 11 : 0;
                exp_value<=tick>=80 && tick<120 ? 2 : 0;
                if (tick==121) state<=STOP;
                else tick<=tick+1'b1;
            end
        endcase
    end

    // P3 is the request loopback. The two feedback branches need it
    // settled low on tick 39 after at least twenty low clocks.
    wire [3:0] pins = {state==SEND && tick==39 ? 1'b0 : noise[3],noise[2:0]};
    wire [3:0] oe, value;
    wire [5:0] pc;
    wire running, done, fault;
    wire [15:0] elapsed;
    ev_core core(.clk(clk),.rst_n(state!=RESET),
        .wr(1'b0),.wr_addr(6'd0),.wr_data(32'd0),.start(state==ARM),
        .chain(1'b0),.tx(tx),.pins(pins),.oe(oe),.value(value),.pc(pc),
        .running(running),.done(done),.fault(fault),.progress(elapsed));

    // Map the reference machine to instruction boundaries. The mapping
    // deliberately fixes this image's PC layout so drift must be reviewed.
    wire [5:0] base = state==FIRST ? 0 : (line==1 ? 4 : 29)+4*ones;
    wire alternate = state==SEND && tick>=19 && !valid;
    wire [5:0] next_pc = stuffer ? base+(line==2 && tick==39) :
        alternate ? (line==1 ? 55+(tick==39) : 57) :
        base+(tick<18 ? 0 : tick==18 ? 1 : tick<39 ? 2 : 3);
    wire [6:0] age = stuffer ? (line==2 && tick==39 ? 0 : tick) :
        tick<18 ? tick : (tick==18 || (tick==39 && !(alternate && line==2))) ?
        0 : tick-19;
    wire [5:0] end_pc = tick<80 ? 58 : tick<120 ? 59 : tick==120 ? 60 : 61;
    wire [6:0] end_age = tick<80 ? tick : tick<120 ? tick-80 : 0;
    wire boundary = state==ARM ? (pc==0 && elapsed==0) :
        state==FIRST || state==SEND ? (tick<40 && pc==next_pc && elapsed==age &&
        (state==FIRST || (ones<=6 && (line==1 || line==2)))) :
        state==ENDING ? (tick<=121 && pc==end_pc && elapsed==end_age) :
        state==STOP || state==FAILED;
    assign ok = state==RESET || (boundary && oe==exp_oe && value==exp_value &&
        running==(state==FIRST || state==SEND || state==ENDING) &&
        done==(state==STOP || state==FAILED) && fault==(state==FAILED));
    assign stuffed = stuffer && tick==39;
    assign finished = state==STOP && done && !fault;
endmodule
`default_nettype wire
