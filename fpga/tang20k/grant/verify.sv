`timescale 1ns/1ps
`default_nettype none
module verify;
    reg clk=0, rx=1;
    wire tx;
    wire [5:0] leds;
    always #5 clk=!clk;
    tang_grant dut(.clk27(clk),.uart_rx(rx),.uart_tx(tx),.led_n(leds));
    task ticks(input integer n);
        repeat(n) @(negedge clk);
    endtask
    task send(input [7:0] value, input integer period, input reg good);
        integer i;
        begin
            rx=0; ticks(period);
            for(i=0;i<8;i=i+1) begin rx=value[i]; ticks(period); end
            rx=good; ticks(period); rx=1;
        end
    endtask
    task read_byte(output reg [7:0] result);
        integer i;
        begin
            @(negedge tx); ticks(117);
            if(tx!==0) $fatal(1,"bad start");
            for(i=0;i<8;i=i+1) begin ticks(234); result[i]=tx; end
            ticks(234); if(tx!==1) $fatal(1,"bad stop");
        end
    endtask
    task trial(input [7:0] token, input [7:0] tag, input integer period);
        reg [7:0] f[0:11];
        reg [7:0] sum,word;
        reg [3:0] expected;
        integer i,k;
        begin
            expected=0; word=255;
            for(i=3;i>=0;i=i-1) begin
                k=i^token[5:4];
                if(token[k]) begin expected=1<<k; word=token^(49*(k+1)); end
            end
            send(token,period,1); sum=0;
            for(i=0;i<12;i=i+1) begin read_byte(f[i]); sum=sum^f[i]; end
            $display("EVG token=%h seq=%h owner=%h sample=%h flags=%h cycles=%0d error=%h",
                token,f[3],f[5],f[6],f[7],{f[9],f[8]},f[10]);
            if ({f[2],f[1],f[0]}!==24'h475645 || f[3]!==tag || f[4]!==token ||
                f[5][3:0]!==expected || f[5][7:4]!== (token[7:6]==3 ? ~expected : expected) ||
                f[6]!==word || f[7]!== (expected==0 ? 3 : 1) || f[10]!==0 || sum!==0 ||
                {f[9],f[8]}!==16'd373)
                $fatal(1,"bad reply token %h expected %h data %h",token,expected,word);
            ticks(300);
        end
    endtask
    initial begin
        ticks(3500);
        send(8'h56,234,0); repeat(2700) begin ticks(1); if (tx!==1) $fatal(1,"bad stop accepted"); end
        trial(8'h5a,0,235);
        trial(8'h80,1,234);
        trial(8'hff,2,233);
        trial(8'h07,3,234);
        trial(8'hc2,4,234);
        $display("PASS physical UART simulation, stop rejection, all injection times, idle and clean recovery");
        $finish;
    end
    initial begin ticks(200000); $fatal(1,"simulation timeout"); end
endmodule
`default_nettype wire
