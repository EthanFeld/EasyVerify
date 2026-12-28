`default_nettype none
// Manchester source independent of receiver actions. All payload bits and
// legal pairs of sampled half widths are free choices at every midpoint.
module cdr_formal(input wire clk, input wire raw, input wire [3:0] widths,
    input wire [1:0] noise, input wire [7:0] tx,
    output wire [3:0] value, oe, output wire ok, recovered);
    localparam RESET=0, ARM=1, FIRST=2, STREAM=3;
    reg [1:0] state=RESET;
    reg [2:0] phase, period, second;
    reg data, following, driving;

    function [2:0] width(input [1:0] sel);
        width = sel==0 ? 2 : sel==1 ? 4 : 3;
    endfunction
    wire [2:0] left = width(widths[1:0]);
    wire [2:0] right = width(widths[3:2]);
    // Adjacent midpoints must be 5..7 clocks apart. Map the two
    // out-of-window pairs (2,2) and (4,4) onto (2,3) and (4,3).
    wire [2:0] gap = left+(left==right ? 3 : right);

    always @(posedge clk) begin
        case (state)
            RESET: begin
                state<=ARM;
                driving<=0;
            end
            ARM: begin
                state<=FIRST;
                phase<=0;
                period<=left;
                data<=raw;
            end
            FIRST, STREAM: begin
                if (state==STREAM && phase==1) driving<=1;
                if (phase+1==period) begin
                    state<=STREAM;
                    phase<=0;
                    second<=left;
                    period<=gap;
                    if (state==STREAM) data<=following;
                    following<=raw;
                end else phase<=phase+1'b1;
            end
        endcase
    end

    wire polarity = state==FIRST ? !data : phase<second ? data : !following;
    wire [3:0] pins = {noise,1'b1,polarity};
    wire [5:0] pc;
    wire [15:0] progress;
    wire running, done, fault;
    ev_core dut(.clk(clk), .rst_n(state!=RESET), .start(state==ARM),
        .wr(1'b0), .wr_addr(6'd0), .wr_data(32'd0), .chain(1'b0),
        .tx(tx), .pins(pins), .oe(oe), .value(value), .pc(pc),
        .running(running), .done(done), .fault(fault), .progress(progress));

    // phase zero denotes the line midpoint at the sampling edge. STEP
    // runs at +1, so the output register is observed before edge +2.
    wire strobe = state==STREAM && phase==2;
    wire [3:0] expected = strobe ? {1'b1,data,2'b00} : 0;
    wire aligned = state==FIRST && phase==1 || state==STREAM && phase==4;
    wire legal = state==ARM || (phase<period &&
        (state==FIRST ? period>=2 && period<=4 :
            period>=5 && period<=7 && second>=2 && second<=4 &&
            period-second>=2 && period-second<=4));
    assign ok = state==RESET || (legal && (!aligned || pc==1) &&
        progress==0 && running==(state!=ARM) && !done && !fault &&
        oe==(driving ? 12 : 0) && value==expected);
    assign recovered = strobe && oe==12 && value==expected;
endmodule
`default_nettype wire
