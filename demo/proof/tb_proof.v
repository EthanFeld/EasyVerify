// All images run on the submitted core, with already-synchronized pin samples.
// Feed every tick from the supplied stream until HALT or fault. No wrapper.
`timescale 1ns/1ps
`default_nettype none
module tb_proof;
    reg clk = 0, rst_n = 0, wr = 0, start = 0;
    reg [5:0] addr;
    reg [31:0] data;
    reg [7:0] tx;
    reg [3:0] pins = 0;
    wire [3:0] value, oe;
    wire [7:0] rx;
    wire running, done, fault;

    ev_core dut(.clk(clk), .rst_n(rst_n), .wr(wr), .wr_addr(addr), .wr_data(data),
        .start(start), .chain(1'b0), .tx(tx), .pins(pins), .value(value),
        .oe(oe), .rx(rx), .running(running), .done(done), .fault(fault),
        .pc(), .retire());

    task tick;
        begin #4 clk = 1; #4 clk = 0; end
    endtask

    integer fd, words, i;
    initial begin
        fd = $fopen("replay.dat","r");
        if (!fd) $fatal(1,"missing replay data");
        while ($fscanf(fd,"%d %h",words,tx)==2) begin
            if (words<1 || words>64) $fatal(1,"invalid program length");
            rst_n = 0;
            tick();
            rst_n = 1;
            wr = 1;
            for (i=0; i<words; i=i+1) begin
                addr = i[5:0];
                if ($fscanf(fd,"%h",data)!=1) $fatal(1,"missing word");
                tick();
            end
            wr = 0;
            start = 1;
            tick();
            start = 0;
            $display("START");
            for (i=0; !done && i<512; i=i+1) begin
                if ($fscanf(fd,"%h",pins)!=1) $fatal(1,"missing pins");
                tick();
                $display("T %h%h%h %h %b %b %b",value,oe,rx,dut.shift,running,done,fault);
            end
            if (!done) $fatal(1,"timeout");
        end
        $fclose(fd);
    end
endmodule
`default_nettype wire
