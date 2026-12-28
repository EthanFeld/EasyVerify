`default_nettype none
// A bit-stream source may change any pin on any clock. Only valid at
// IDLE or SEND+4 and data at CHOOSE can influence a transmitted cell.
module tx_formal(input wire clk, input wire [3:0] pins, input wire [7:0] tx,
    output wire [3:0] value, oe, output wire ok, returned);
    localparam RESET=0, ARM=1, IDLE=2, CHOOSE=3, SEND=4, TAIL=5,
               CHECK=6, HALTING=7, STOP=8;
    reg [3:0] state=RESET;
    reg [4:0] tick;
    reg data;
    reg [3:0] expected, drive;
    wire [4:0] extension = data ? 12 : 15;
    wire [3:0] first = data ? 2 : 1;
    wire [3:0] second = data ? 1 : 2;

    always @(posedge clk) begin
        case (state)
            RESET: begin
                expected<=0;
                drive<=0;
                state<=ARM;
            end
            ARM: state<=IDLE;
            IDLE: if (pins[3]) state<=CHOOSE;
            CHOOSE: begin
                data<=pins[2];
                tick<=0;
                state<=SEND;
            end
            SEND: begin
                drive<=3;
                expected<=tick<3 ? first : second;
                if (tick==4) begin
                    state<=pins[3] ? CHOOSE : TAIL;
                    tick<=0;
                end else tick<=tick+1'b1;
            end
            // At +5 either CHOOSE holds the second level, or the
            // transmitter finishes the last half and extends positive.
            TAIL: begin
                drive<=3;
                if (tick==extension+1) begin
                    expected<=0;
                    state<=CHECK;
                end else begin
                    expected<=tick==0 ? second : 1;
                    tick<=tick+1'b1;
                end
            end
            CHECK: state<=pins[3] ? HALTING : IDLE;
            HALTING: state<=STOP;
        endcase
    end

    wire [5:0] pc;
    wire [15:0] progress;
    wire running, done, fault;
    ev_core dut(.clk(clk), .rst_n(state!=RESET), .start(state==ARM),
        .wr(1'b0), .wr_addr(6'd0), .wr_data(32'd0), .chain(1'b0),
        .tx(tx), .pins(pins), .oe(oe), .value(value), .pc(pc),
        .running(running), .done(done), .fault(fault), .progress(progress));

    // Relate abstract phases to the assembled control flow. No input
    // assumptions are used in the temporal induction.
    wire [5:0] base = data ? 10 : 2;
    wire [5:0] addr =
        state==ARM || state==IDLE ? 0 :
        state==CHOOSE ? 1 :
        state==SEND ? base+(tick<3 ? 0 : tick==3 ? 1 : 2) :
        state==TAIL ? base+(tick==0 ? 3 : tick<=extension ? 4 : 5) :
        base+(state==CHECK ? 6 : 7);
    wire [4:0] age =
        state==SEND && tick<3 ? tick :
        state==TAIL && tick>0 && tick<=extension ? tick-1'b1 : 0;
    wire legal = state<=STOP && (state!=SEND || tick<=4) &&
        (state!=TAIL || tick<=extension+1);
    assign ok = state==RESET || (legal && pc==addr && progress==age &&
        running==(state!=ARM && state!=STOP) && done==(state==STOP) &&
        !fault && oe==drive && value==expected);
    assign returned = state==IDLE && oe==3 && value==0;
endmodule
`default_nettype wire
