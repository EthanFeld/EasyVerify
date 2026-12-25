// The Yosys script exposes four internal wires as observation ports.
// They are driven by the original implementation, including instruction RAM.
module ev_properties (
    input wire clk, rst_n, wr, start, chain,
    input wire [5:0] wr_addr,
    input wire [31:0] wr_data,
    input wire [7:0] tx,
    input wire [3:0] pins,
    output wire running, done, fault, retire,
    output wire [3:0] value, oe,
    output wire [5:0] pc,
    output wire [7:0] rx,
    output wire [31:0] insn,
    output wire released, restarted
);
    wire [15:0] elapsed;
    wire [7:0] shift;
    wire [3:0] remaining;
    ev_core dut (.*);

    wire valid_age = insn[31:30] == 0 ? elapsed <= {7'd0, insn[8:0]} :
                     insn[31:30] == 1 ? elapsed <= insn[15:0] : elapsed == 0;
    wire legal = (!running || valid_age) && !(running && done) &&
                 (!fault || (done && !running && value == 0 && oe == 0));
    wire [23:0] io_state = {value, oe, rx, shift};
    wire [48:0] state = {running, done, fault, pc, elapsed, io_state};

    // Snapshots let the solver examine one transition from any state.
    reg prior_legal, reset, active, launch, write_zero, advance;
    reg [48:0] before_state;
    reg [31:0] word, written;
    reg [7:0] data;
    reg [3:0] samples, repeats;
    always @(posedge clk) begin
        prior_legal <= legal;
        reset <= !rst_n;
        active <= running;
        launch <= start;
        advance <= chain;
        write_zero <= wr && wr_addr == 0;
        before_state <= state;
        word <= insn;
        written <= wr_data;
        data <= tx;
        samples <= pins;
        repeats <= remaining;
    end
    wire [5:0] addr = before_state[45:40];
    wire [15:0] age = before_state[39:24];
    wire [7:0] old_rx = before_state[15:8];
    wire [7:0] old_tx = before_state[7:0];
    wire hit = samples[word[29:28]] == word[27];
    wire [2:0] sample_id = word[18:16];
    wire [3:0] times_left = repeats == 0 ? word[12:9] : repeats - 1'b1;

    // First time step is deliberately skipped. Every assertion is about
    // state after exactly one edge and its pre-edge snapshot.
    always @* begin
        assert(retire == (running && insn[31:30] == 3));
        if (reset || prior_legal)
            assert(legal);
        if (reset) begin
            assert(state == 0 && remaining == 0);
        end else if (!active) begin
            if (launch) begin
                assert(running && !done && !fault && pc == 0);
                assert(elapsed == 0 && remaining == 0 && io_state == {16'd0, data});
                if (write_zero) assert(insn == written);
            end else begin
                assert(state == before_state && remaining == repeats);
            end
        end else begin
            // Even a write targeting the executing word cannot alter it.
            if (pc == addr) assert(insn == word);
            if (word[31:30] != 0 && !(word[31:30] == 3 && advance))
                assert(remaining == repeats);
            case (word[31:30])
                0: begin
                    assert(running);
                    if (age != 0) begin
                        assert(io_state == before_state[23:0]);
                    end else begin
                        if (sample_id >= 1 && sample_id <= 4)
                            assert(rx == {old_rx[6:0], samples[sample_id - 1'b1]});
                        else assert(rx == old_rx);
                        if (!word[19]) assert(shift == old_tx);
                        else if (word[21]) assert(shift == {old_tx[6:0], old_tx[7]});
                        else assert(shift == {old_tx[0], old_tx[7:1]});
                        assert(value[3:1] == word[29:27] && oe[3:1] == word[25:23]);
                        if (word[21:20] != 3) assert(oe[0] == word[22]);
                        case (word[21:20])
                            0: assert(value[0] == word[26]);
                            1: assert(value[0] == old_tx[0]);
                            2: assert(value[0] == old_tx[7]);
                            3: assert(!value[0] && oe[0] != old_tx[7]);
                        endcase
                    end
                    if (age[8:0] != word[8:0])
                        assert(pc == addr && elapsed == age + 16'd1 && remaining == repeats);
                    else begin
                        assert(elapsed == 0);
                        if (word[12:9] != 0) assert(remaining == times_left);
                        else assert(remaining == repeats);
                        if (word[12:9] != 0 && times_left != 0)
                            assert(pc == addr - {3'b000, word[15:13]});
                        else assert(pc == addr + 6'd1);
                    end
                end
                1: begin
                    assert(rx == old_rx && shift == old_tx);
                    if (hit) begin
                        assert(running && pc == addr + 6'd1 && elapsed == 0);
                        assert(io_state == before_state[23:0]);
                    end else if (age == word[15:0]) begin
                        assert(!running && done && fault && pc == addr);
                        assert(value == 0 && oe == 0);
                    end else begin
                        assert(running && pc == addr && elapsed == age + 16'd1);
                        assert(io_state == before_state[23:0]);
                    end
                end
                2: begin
                    assert(running && io_state == before_state[23:0]);
                    assert(pc == (hit ? word[5:0] : addr + 6'd1));
                end
                3: begin
                    if (advance) begin
                        assert(running && pc == 0 && done == before_state[47]);
                        assert(elapsed == 0 && remaining == 0);
                        assert({value,oe} == before_state[23:16]);
                        assert(rx == 0 && shift == data);
                    end else begin
                        assert(!running && done && pc == addr && io_state == before_state[23:0]);
                    end
                    if (prior_legal) assert(!fault);
                end
            endcase
        end
    end

    // Cover a real drive, a WAIT timeout releasing it and immediate recovery.
    assign released = !reset && active && word[31:30] == 1 && !hit &&
                      before_state[19:16] != 0 && fault && done && oe == 0;
    reg was_released;
    always @(posedge clk) was_released <= released;
    assign restarted = was_released && running && !fault && !done && pc == 0;
endmodule
