`default_nettype none

// Fixed-latency execution on synchronized pins. Program RAM has a combinational
// read port and is deliberately not reset. Load a complete image before start.
module ev_core (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        wr,
    input  wire [5:0]  wr_addr,
    input  wire [31:0] wr_data,
    input  wire        start,
    input  wire        chain,
    output wire        retire,
    input  wire [7:0]  tx,
    input  wire [3:0]  pins,
    output reg  [3:0]  value,
    output reg  [3:0]  oe,
    output reg  [7:0]  rx,
    output reg         running,
    output reg         done,
    output reg         fault,
    output reg  [5:0]  pc
);
    localparam [1:0] STEP = 2'b00, WAIT_PIN = 2'b01,
                     BRANCH = 2'b10, HALT = 2'b11;
    reg [31:0] mem [0:63];
    reg [7:0] shift;
    reg [15:0] elapsed;
    reg [3:0] remaining;

    always @(posedge clk)
        if (rst_n && wr && !running)
            mem[wr_addr] <= wr_data;

    wire [31:0] insn = mem[pc];
    // The wrapper commits RX on this edge, before a chained byte clears it.
    assign retire = running && insn[31:30] == HALT;
    wire [1:0] mode = insn[21:20];
    wire [2:0] sample = insn[18:16];
    wire [1:0] sample_idx = sample[1:0] - 2'd1;
    wire [3:0] extra = insn[12:9];
    wire [5:0] back = {3'd0, insn[15:13]};
    wire match_pin = pins[insn[29:28]] == insn[27];
    wire [5:0] next_pc = pc + 6'd1;

    reg [3:0] step_value, step_oe;
    always @* begin
        step_value = insn[29:26];
        step_oe = insn[25:22];
        case (mode)
            2'd1: step_value[0] = shift[0];
            2'd2: step_value[0] = shift[7];
            2'd3: begin
                step_value[0] = 1'b0;
                step_oe[0] = !shift[7];
            end
            default: begin end
        endcase
    end

    always @(posedge clk) begin
        if (!rst_n || (!running && start)) begin
            running <= rst_n && start;
            done <= 1'b0;
            fault <= 1'b0;
            value <= 4'b0;
            oe <= 4'b0;
            rx <= 8'b0;
            pc <= 6'b0;
            shift <= rst_n ? tx : 8'b0;
            remaining <= 4'b0;
            elapsed <= 16'b0;
        end else if (running) begin
            case (insn[31:30])
                STEP: begin
                    // Drive, sample and rotate exactly once, using the old TX.
                    if (elapsed == 16'd0) begin
                        value <= step_value;
                        oe <= step_oe;
                        if (sample >= 3'd1 && sample <= 3'd4)
                            rx <= {rx[6:0], pins[sample_idx]};
                        if (insn[19])
                            shift <= mode[1] ? {shift[6:0], shift[7]}
                                             : {shift[0], shift[7:1]};
                    end
                    if (elapsed[8:0] == insn[8:0]) begin
                        elapsed <= 16'd0;
                        // Zero denotes the first trip. One denotes the last.
                        if (extra != 4'd0) begin
                            remaining <= (remaining == 4'd0)
                                       ? extra : remaining - 4'd1;
                            pc <= (remaining == 4'd1) ? next_pc : pc - back;
                        end else begin
                            pc <= next_pc;
                        end
                    end else begin
                        elapsed <= elapsed + 16'd1;
                    end
                end
                WAIT_PIN: begin
                    // A matching last sample is a success.
                    if (match_pin) begin
                        pc <= next_pc;
                        elapsed <= 16'd0;
                    end else if (elapsed == insn[15:0]) begin
                        running <= 1'b0;
                        done <= 1'b1;
                        fault <= 1'b1;
                        value <= 4'd0;
                        oe <= 4'd0;
                    end else begin
                        elapsed <= elapsed + 16'd1;
                    end
                end
                BRANCH: pc <= match_pin ? insn[5:0] : next_pc;
                HALT: begin
                    // Keep both pad latches unchanged, even between bytes.
                    if (chain) begin
                        pc <= 6'd0;
                        elapsed <= 16'd0;
                        remaining <= 4'd0;
                        shift <= tx;
                        rx <= 8'd0;
                    end else begin
                        running <= 1'b0;
                        done <= 1'b1;
                    end
                end
            endcase
        end
    end
endmodule

`default_nettype wire
