`timescale 1ps/1ps
`default_nettype none
// A file of public host commands and pin levels drives one unmodified chip.
// Change pins at the falling edge, sample one half-period after each rising
// edge. The controller input is the resolved MISO pad with an idle bias of 0.
module spi_pins;
    reg clk = 0, rst_n = 0;
    reg [7:0] host = 0, controller = 8'h14;
    wire [7:0] response, value, enables;
    wire [7:0] pins = {controller[7:1], enables[0] ? value[0] : 1'b0};
`ifdef USE_POWER_PINS
    supply1 power;
    supply0 ground;
`endif
    tt_um_easyverify dut (
`ifdef USE_POWER_PINS
        .VPWR(power), .VGND(ground),
`endif
        .clk(clk), .rst_n(rst_n), .ena(1'b1),
        .ui_in(host), .uio_in(pins), .uo_out(response),
        .uio_out(value), .uio_oe(enables)
    );
    time half_ps;
    integer inputs, outputs, tick, id, count;
    initial begin
        if (!$value$plusargs("half=%d", half_ps) || half_ps <= 0)
            $fatal(1,"invalid clock period");
        forever #(half_ps) clk = !clk;
    end

    initial begin
        inputs = $fopen("stimulus.txt","r");
        outputs = $fopen("trace.csv","w");
        if (!inputs || !outputs) $fatal(1,"cannot open SPI replay files");
        if (!$value$plusargs("count=%d",count) || count <= 0)
            $fatal(1,"missing stimulus length");
        $fdisplay(outputs,"cycle,test,ui_in,uio_in,uo_out,uio_out,uio_oe");
        repeat (6) @(negedge clk);
        rst_n = 1;
        for (tick=0; tick<count; tick=tick+1) begin
            if ($fscanf(inputs,"%d %d %d", id, host, controller) != 3)
                $fatal(1,"short stimulus at cycle %0d",tick);
            @(negedge clk);
            if (^{response, value, enables, pins} === 1'bx)
                $fatal(1,"unknown at cycle %0d response=%b value=%b oe=%b pins=%b",
                       tick,response,value,enables,pins);
            $fdisplay(outputs,"%0d,%0d,%0d,%0d,%0d,%0d,%0d",
                      tick, id, host, pins, response, value, enables);
        end
        $fclose(outputs);
        $fclose(inputs);
        $display("Recorded %0d public pin samples", count);
        $finish;
    end
endmodule
`default_nettype wire
