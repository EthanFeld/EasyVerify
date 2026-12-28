`default_nettype none
// Compare the complete architectural state with a parallel-equation ISA
// specification. No reset, instruction, state or input is assumed here.
module refinement(
    input wire clk, rst_n, wr, start, chain,
    input wire [5:0] wr_addr,
    input wire [31:0] wr_data,
    input wire [7:0] tx,
    input wire [3:0] pins,
    output wire [5:0] pc,
    output wire [3:0] value, oe, remaining,
    output wire [7:0] rx, shift,
    output wire [15:0] elapsed,
    output wire [31:0] insn,
    output wire running, done, fault, retire,
    output wire fetch_ok, state_ok, memory_ok
);
    // Yosys exposes these registers after mapping the DUT's own RAM.
    // Bit 0 of word a is ram[32*a]. The runner generates only port names.
    wire [2047:0] ram;
    ev_core dut(
        `include "words.vh"
        .*
    );
    wire [31:0] word = ram[{pc,5'd0} +: 32];
    wire [1:0] opcode = word[31:30];
    wire retiring = running && opcode==3;
    assign fetch_ok = insn==word && retire==retiring;

    // Evaluate all writes and all non-writes, including reset, an idle
    // launch with a simultaneous write, and attempts during execution.
    reg [2047:0] expected_ram;
    genvar a;
    generate for (a=0;a<64;a=a+1) begin: storage
        always @(posedge clk)
            expected_ram[32*a +: 32] <= wr_addr==a && wr && !running && rst_n
                ? wr_data : ram[32*a +: 32];
    end endgenerate
    assign memory_ok = ram==expected_ram;

    `include "execute.vh"
    wire [52:0] actual = {running,done,fault,pc,elapsed,remaining,shift,rx,value,oe};
    reg [52:0] expected;
    always @(posedge clk)
        expected <= {busy,finished,failed,address,age,trips,outgoing,incoming,pads};
    assign state_ok = actual==expected;
endmodule
`default_nettype wire
