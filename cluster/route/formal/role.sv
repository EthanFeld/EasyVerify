`default_nettype none

// One concrete role, checked from a fresh start through HALT or chaining.
// Pin values are free on every tick except the four named reads (one at
// a leaf, three at the root). A valid schedule must supply those bits.
module role(
    input wire clk, left_in, right_in, preference_in, permission_in,
    input wire [3:0] idle,
    input wire [7:0] tx,
    input wire chain,
    output wire ok
);
    `include "role.vh"
    localparam LAST=16*D, UP=8*H, DOWN=LAST-UP, ROOT=H==D, LEAF=H==0;
    reg [7:0] cycle=0;
    reg left, right, preference, permission, again;
    reg [7:0] payload, next_payload;
    wire [7:0] tick=cycle-2;
    wire [7:0] prior=tick-1;
    always @(posedge clk) begin
        cycle <= cycle+1'b1;
        if (cycle==1) begin
            left <= left_in;
            right <= right_in;
            preference <= preference_in;
            permission <= permission_in;
            payload <= tx;
        end
        if (tick==LAST) begin
            again <= chain;
            next_payload <= tx;
        end
    end

    wire pending, grant_left, grant_right;
    grant_cell spec(left,right,preference,ROOT || permission,
                    pending,grant_left,grant_right);
    wire [3:0] pins;
    assign pins[0] = !ROOT && tick==DOWN-1 ? permission : idle[0];
    assign pins[1] = !LEAF && tick==UP-2 ? left : idle[1];
    assign pins[2] = !LEAF && tick==UP-1 ? right : idle[2];
    assign pins[3] = !LEAF && tick==UP-3 ? preference : idle[3];

    wire [3:0] value,oe;
    wire [7:0] rx,shift;
    wire [5:0] pc;
    wire running,done,fault,retire,cleared;
    ev_core chip(.clk(clk),.rst_n(cycle!=0),.wr(1'b0),.wr_addr(6'd0),
        .wr_data(32'd0),.start(cycle==1),.chain(chain),.tx(tx),.pins(pins),
        .value(value),.oe(oe),.rx(rx),.pc(pc),.running(running),.done(done),
        .fault(fault),.retire(retire),.probe_clear(cleared),.probe_shift(shift));

    // Observations are made just before the current execution edge. Pads
    // already hold the values assigned on the previous one.
    wire upward = !ROOT && prior>=UP && prior<UP+6;
    wire downward = !LEAF && prior>=DOWN && prior<DOWN+6;
    wire [3:0] mask = {1'b0,downward,downward,upward};
    wire [3:0] driven = {1'b0,grant_right,grant_left,LEAF ? payload[0] : pending};
    wire entry = running && !done && !retire && pc==0 && cleared &&
                 value==0 && oe==0 && rx==0;
    wire [7:0] answer = {7'b0,LEAF && permission};
    wire during = running && !fault && !done && pc<WORDS && retire==(tick==LAST)
               && oe==mask && (value & mask)==(driven & mask)
               && (tick!=0 || (entry && shift==payload))
               && (tick!=LAST || rx==answer);
    reg failed=0;
    always @(posedge clk)
        if (cycle>=2 && tick<=LAST && !during) failed <= 1;
    wire finished = !running && done && !retire && oe==0 && rx==answer;
    assign ok = tick==LAST+1 && !failed && !fault &&
                (again ? entry && shift==next_payload : finished);
endmodule

`default_nettype wire
