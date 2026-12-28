`default_nettype none
// Follow one arbitrary leaf. A whole sibling book is replaced by its
// proved maximum at each height. Siblings can vary on *every* row, so
// they over-approximate real traffic, including any strategy feedback.
module service(
    input wire clk,freeze,start_held,
    input wire [15:0] choose,initial_phase,
    input wire [3:0] last_bit,
    input wire [1:0] own_raw,opposite_raw,
    input wire [31:0] siblings,
    output reg [15:0] phase,watch,mask,
    output reg [16:0] misses,
    output wire eligible,fill,ok,starved
);
    `include "tables.vh"
    reg init=1,held;
    wire [15:0] configuration=16'hffff>>(15-(last_bit<2?2:last_bit));
    wire [1:0] own=own_raw==3 ? 0 : own_raw;
    wire [1:0] opposite=opposite_raw==3 ? 0 : opposite_raw;
    wire [1:0] up[0:16];
    wire [16:0] permit;
    wire [15:0] stronger;
    assign up[0]=own;
    for(genvar k=0;k<16;k=k+1) begin: path
        wire [1:0] raw=siblings[2*k+:2];
        wire [1:0] other=raw==3?0:raw;
        wire [3:0] combine=route({phase[k],
            (watch[k]?other:up[k]),(watch[k]?up[k]:other)});
        assign stronger[k]=mask[k] && other>own;
        assign up[k+1]=mask[k]?combine[3:2]:up[k];
        assign permit[k]=permit[k+1] &&
            (!mask[k] || (watch[k]?combine[1]:combine[0]));
    end
    wire [3:0] decision=clear_market(held?{opposite,up[16]}:{up[16],opposite});
    assign permit[16]=held?decision[1]:decision[0];
    assign fill=permit[0];
    assign eligible=own!=0 && !(|stronger) && opposite!=0 &&
        (own==2 || opposite==2);

    always @(posedge clk) begin
        init<=0;
        if(init) begin
            mask<=configuration;
            watch<=choose&configuration;
            phase<=initial_phase&configuration;
            held<=start_held;
            misses<=0;
        end else begin
            if(!freeze)phase<=(phase+1'b1)&mask;
            held<=held^fill;
            if(!eligible || fill)misses<=0;
            else misses<=misses+1'b1;
        end
    end
    // M = 2^D - 1. When phase==watch the watched leaf has rank 0
    // and cannot lose if eligible. The counter resets on that transition,
    // at exactly the point where the cyclic distance wraps.
    wire [15:0] distance=(phase-watch-1'b1)&mask;
    wire valid_mask=mask>=7 && (mask&(mask+16'd1))==0;
    assign starved=!init && misses>{1'b0,mask};
    assign ok=init || (valid_mask && watch<=mask && phase<=mask &&
        misses<={1'b0,distance} && !starved &&
        (!eligible || watch!=phase || fill) && (!fill || eligible));
endmodule
`default_nettype wire
