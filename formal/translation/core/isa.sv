// Combinational view of exactly the equations used by refinement.sv.
module isa(
    input wire [31:0] word,
    input wire [5:0] pc,
    input wire [15:0] elapsed,
    input wire [3:0] remaining, value, oe, pins,
    input wire [7:0] shift, tx, rx,
    input wire chain,
    output wire [52:0] result
);
    wire rst_n=1, running=1, done=0, fault=0, start=0;
    wire [1:0] opcode=word[31:30];
    wire retiring=opcode==3;
    `include "execute.vh"
    assign result={busy,finished,failed,address,age,trips,outgoing,incoming,pads};
endmodule
