`timescale 1ns/1ps
`default_nettype none
`include "dimensions.vh"
module verify;
    reg clk=0, rx=1;
    wire tx;
    wire [5:0] leds;
    always #5 clk=!clk;
    tang_cluster dut(.clk27(clk),.uart_rx(rx),.uart_tx(tx),.led_n(leds));
    localparam L=1<<`EV_DEPTH;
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
    task trial(input [7:0] token, input [7:0] tag, input integer period, input reg reject);
        reg [7:0] frame[0:9];
        reg [7:0] sum,answer;
        reg a,b;
        integer i,j;
        begin
            answer=0;
            for(i=0;i<8;i=i+1) begin
                a=0; b=0;
                for(j=0;j<L;j=j+1) begin
                    a=a|token[(i+j)%8]; b=b|token[(i+j+4)%8];
                end
                answer[i]=a&b;
            end
            send(token,period,1); sum=0;
            for(i=0;i<10;i=i+1) begin read_byte(frame[i]); sum=sum^frame[i]; end
            if ({frame[1],frame[0]}!==16'h5645 || frame[2]!==8'h40+`EV_DEPTH ||
                frame[3]!==tag || frame[4]!==token || frame[5]!== (reject ? 0 : answer) ||
                (L==4 && {frame[7],frame[6]}!==(reject ? 399 : 366)) ||
                frame[8]!== (reject ? 8'he1 : 8'hac) || sum!==0)
                $fatal(1,"bad reply token %h tag %h data %h expected %h status %h sum %h",
                    token,frame[3],frame[5],answer,frame[8],sum);
            $display("PASS %h tag=%h data=%h cycles=%0d status=%h",token,tag,frame[5],{frame[7],frame[6]},frame[8]);
            ticks(300);
        end
    endtask
    initial begin
        ticks(1400);
        send(8'h56,234,0); repeat(3000) begin ticks(1); if (tx!==1) $fatal(1,"bad stop accepted"); end
        trial(8'h36,0,235,0); trial(8'hff,1,234,0);
        trial(8'hff,8'hff,234,1); trial(8'h03,0,233,0);
        $display("PASS external UART, bad stop, four packets, timeout and recovery");
        $finish;
    end
    initial begin ticks(180000); $fatal(1,"simulation timeout state %d",dut.state); end
endmodule
`default_nettype wire
