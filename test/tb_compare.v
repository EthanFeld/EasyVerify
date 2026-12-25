`timescale 1ns/1ps

module tb_compare;
    reg clk, rst_n, wr, start;
    reg [5:0] wr_addr;
    reg [31:0] wr_data;
    reg [7:0] tx;
    reg [3:0] pins;
    wire [3:0] value, oe;
    wire [7:0] rx;
    wire running, done, fault;
    wire [5:0] pc;

    ev_core dut (
        .clk(clk), .rst_n(rst_n), .wr(wr), .wr_addr(wr_addr), .wr_data(wr_data),
        .start(start), .chain(1'b0), .retire(), .tx(tx), .pins(pins), .value(value), .oe(oe), .rx(rx),
        .running(running), .done(done), .fault(fault), .pc(pc)
    );

    integer stream, index, addr, t;
    reg [31:0] ncases, nwords, ticks, meta, vector;
    reg [63:0] total;
    reg [5:0] issue_pc;
    reg last_tick;

    task read_word(output reg [31:0] word);
        begin
            if ($fread(word, stream) != 4)
                $fatal(1, "case=%0d cycle=%0d truncated input", index, t);
        end
    endtask

    // Drive on the low phase. Check after the rising-edge NBA updates.
    task tick;
        begin
            #5 clk = 1;
            #5 clk = 0;
        end
    endtask

    initial begin
        clk = 0; rst_n = 0; start = 0; wr = 0;
        wr_addr = 0; wr_data = 0; pins = 0; tx = 0;
        total = 0; index = 0; t = 0;
        stream = $fopen("vectors.bin", "rb");
        if (!stream) $fatal(1, "Cannot open vectors.bin");
        read_word(ncases);
        tick;
        if ({running, done, fault, value, oe, rx} !== 19'b0)
            $fatal(1, "Unexpected output on reset");
        rst_n = 1;

        // Deliberately reuse the same engine between test cases. Both
        // successful and timed out transfers must restart cleanly.
        for (index = 0; index < ncases; index = index + 1) begin
            read_word(nwords);
            read_word(ticks);
            read_word(meta);
            wr = 1;
            for (addr = 0; addr < nwords; addr = addr + 1) begin
                wr_addr = addr[5:0];
                read_word(wr_data);
                tick;
            end
            wr = 0; start = 1; tx = meta[7:0]; pins = 0;
            tick;
            start = 0;
            if ({running, done, fault, value, oe, rx, pc} !== {1'b1, 24'b0})
                $fatal(1, "case=%0d bad state on start", index);

            for (t = 0; t < ticks; t = t + 1) begin
                read_word(vector);
                pins = vector[27:24];
                issue_pc = pc;
                last_tick = (t == ticks - 1);
                tick;
                if ({value, oe, rx, running, done, fault} !==
                    {vector[19:16], vector[11:8], vector[7:0],
                     !last_tick, last_tick, last_tick & meta[8]}) begin
                    $display("case=%0d cycle=%0d pc=%0d pins=%h", index, t, issue_pc, pins);
                    $display("expected value=%h oe=%h rx=%h running=%b done=%b fault=%b",
                        vector[19:16], vector[11:8], vector[7:0],
                        !last_tick, last_tick, last_tick & meta[8]);
                    $fatal(1, "observed value=%h oe=%h rx=%h running=%b done=%b fault=%b",
                        value, oe, rx, running, done, fault);
                end
            end
            total = total + ticks;
        end
        $fclose(stream);
        $display("PASS cases=%0d cycles=%0d", ncases, total);
        $finish;
    end
endmodule
