`default_nettype none
// At a sample mark, record the first half. The first opposite level in
// the next three samples defines the new midpoint and the decoded bit.
// These states do not use an instruction decoder or the DUT's PC.
module rx_formal(input wire clk, input wire [3:0] pins, input wire [7:0] tx,
    output wire [3:0] value, oe, output wire ok, returned, parked);
    localparam RESET=0, ARM=1, IDLE=2, SAMPLE=3, SEEK=4, STROBE=5,
               CLEAR=6, NEXT=7, PARK=8, POLL=9, RELEASE=10, QUIET=11,
               HALTING=12, STOP=13;
    reg [3:0] state=RESET;
    reg [1:0] tick;
    reg level, missing;
    reg [3:0] expected, drive;

    always @(posedge clk) begin
        case (state)
            RESET: begin
                expected<=0;
                drive<=0;
                state<=ARM;
            end
            ARM: state<=IDLE;
            IDLE: if (pins[1]) state<=SAMPLE;
            SAMPLE: begin
                level<=pins[0];
                tick<=0;
                state<=SEEK;
            end
            SEEK: begin
                if (pins[0]!=level) begin
                    level<=pins[0];
                    missing<=0;
                    state<=STROBE;
                end else if (tick==2) begin
                    missing<=1;
                    state<=PARK;
                end else tick<=tick+1'b1;
            end
            STROBE: begin
                expected<={1'b1,level,2'b00};
                drive<=12;
                state<=CLEAR;
            end
            CLEAR: begin
                expected<=0;
                drive<=12;
                state<=NEXT;
            end
            NEXT: state<=pins[1] ? SAMPLE : QUIET;
            PARK: begin
                expected<=4;
                drive<=12;
                state<=POLL;
            end
            POLL: state<=pins[1] ? PARK : RELEASE;
            RELEASE: begin
                expected<=0;
                drive<=12;
                state<=QUIET;
            end
            QUIET: state<=pins[1] ? HALTING : IDLE;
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

    // The meaning of level changes at acquisition. It selects the first
    // half's search path before the edge and the data path afterwards.
    wire [5:0] seek_addr = level ? 10 : 2;
    wire [5:0] data_addr = level ? 23 : 18;
    wire [5:0] quiet_addr = missing ? seek_addr+6 : data_addr+3;
    wire [5:0] addr =
        state==ARM || state==IDLE ? 0 :
        state==SAMPLE ? 1 :
        state==SEEK ? seek_addr+tick :
        state==STROBE ? data_addr :
        state==CLEAR ? data_addr+1 :
        state==NEXT ? data_addr+2 :
        state==PARK ? seek_addr+3 :
        state==POLL ? seek_addr+4 :
        state==RELEASE ? seek_addr+5 :
        state==QUIET ? quiet_addr : quiet_addr+1;
    wire legal = state<=STOP && (state!=SEEK || tick<=2) &&
        (!(state>=STROBE && state<=NEXT) || !missing) &&
        (!(state>=PARK && state<=RELEASE) || missing);
    assign ok = state==RESET || (legal && pc==addr && progress==0 &&
        running==(state!=ARM && state!=STOP) && done==(state==STOP) &&
        !fault && oe==drive && value==expected);
    assign returned = state==IDLE && oe==12 && value==0;
    assign parked = state==POLL && oe==12 && value==4;
endmodule
`default_nettype wire
