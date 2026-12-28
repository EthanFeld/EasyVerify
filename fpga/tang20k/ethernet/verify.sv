`default_nettype none
// Simulate the complete synthesized top from the 60 MHz domain onward.
// The actual PLL, clock constraint and pin map are used by the Gowin build.
module pll60(input wire clock_in,output wire clock_out,locked);
    assign clock_out=clock_in;
    assign locked=1;
endmodule

module verify;
    reg clk=0, uart_rx=1;
    wire uart_tx;
    wire [5:0] led_n;
    always #1 clk=~clk;
    tang_ethernet dut(.clk27(clk),.uart_rx(uart_rx),.uart_tx(uart_tx),.led_n(led_n));
    integer cycles=0;
    reg [1:0] prev=0;
    integer txfile, rxfile;
    always @(posedge clk) begin
        cycles=cycles+1;
        if (cycles>700000) $fatal(1,"Board simulation timeout");
        if (dut.rst_n) begin
            if (dut.lab.tx_pair!=0)
                $fwrite(txfile,"%d%d",dut.lab.tx_pair,dut.lab.invert);
            else if (prev!=0) $fwrite(txfile,"\n");
            prev<=dut.lab.tx_pair;
            if (dut.lab.rx_valid && dut.lab.rx_ready) begin
                $fwrite(rxfile,"%02x",dut.lab.rx_data);
                if (dut.lab.rx_last) $fwrite(rxfile,"\n");
            end
            if (dut.done) begin
                if (led_n!==6'b100000) $fatal(1,"Board failed, report %h",dut.report);
                $display("REPORT %h",dut.report);
            end
        end
    end

    task query(input [7:0] key);
        reg [9:0] request;
        reg [127:0] response;
        integer i,j;
        begin
            request={1'b1,key,1'b0};
            for (i=0;i<10;i=i+1) begin
                uart_rx=request[i];
                repeat(521) @(negedge clk);
            end
            for (i=0;i<16;i=i+1) begin
                @(negedge uart_tx);
                repeat(260) @(negedge clk);
                if (uart_tx!==0) $fatal(1,"Missing UART start");
                for (j=0;j<8;j=j+1) begin
                    repeat(521) @(negedge clk);
                    response[8*i+j]=uart_tx;
                end
                repeat(521) @(negedge clk);
                if (uart_tx!==1) $fatal(1,"Missing UART stop");
            end
            repeat(521) @(negedge clk);
            $display("UART %h",response);
        end
    endtask

    initial begin
        txfile=$fopen("wire.txt","w");
        rxfile=$fopen("received.txt","w");
        wait(dut.done);
        @(negedge clk);
        query(8'h29);
        query(8'hff);
        $fclose(txfile);
        $fclose(rxfile);
        $finish;
    end
endmodule
`default_nettype wire
