`timescale 1ns/1ps
`default_nettype none
// Test the actual UART once at 521 clocks per bit. The complete regression
// drives bytes into the same bench with variable transmit backpressure.
module pll60(input wire clock_in,output wire clock_out,output wire locked);
  assign clock_out=clock_in;
  assign locked=1;
endmodule
module tb_bench;
  reg clk=0, rst_n=0, valid=0, wire_in=1;
  reg [7:0] byte_in=0;
  reg [3:0] busy=0;
  wire [7:0] byte_out;
  wire send, wire_out;
  wire [5:0] led;
  always #8.333 clk=~clk;
  blind_bench dut(clk,rst_n,byte_in,valid,byte_out,send,|busy);
  tang_blind board(.clk27(clk),.uart_rx(wire_in),.uart_tx(wire_out),.led_n(led));
  reg [7:0] frame [0:511], reply [0:511];
  reg last=0;
  integer i,j,n,m,tag,fd,k,count=0,total,watch=0;
  reg [7:0] rx;
  always @(posedge clk) begin
    if(send && (busy!=0 || last)) $fatal(1,"invalid strobe");
    last<=send;
    if(send) busy<={1'b0,byte_out[2:0]};
    else if(busy!=0) busy<=busy-1;
    watch<=watch+1;
    if(watch>3000000) $fatal(1,"watchdog");
  end
  task serial;
    begin
      for(i=0;i<n;i=i+1) begin
        wire_in=0; repeat(521) @(negedge clk);
        for(j=0;j<8;j=j+1) begin
          wire_in=frame[i][j]; repeat(521) @(negedge clk);
        end
        wire_in=1; repeat(521) @(negedge clk);
      end
    end
  endtask
  task listen;
    integer index,b;
    begin
      for(index=0;index<m;index=index+1) begin
        @(negedge wire_out);
        repeat(260) @(negedge clk);
        if(wire_out!==0) $fatal(1,"UART bad start");
        for(b=0;b<8;b=b+1) begin
          repeat(521) @(negedge clk); rx[b]=wire_out;
        end
        repeat(521) @(negedge clk);
        if(wire_out!==1 || rx!==reply[index])
          $fatal(1,"UART reply byte %0d expected %02x got %02x",index,reply[index],rx);
      end
      $display("PASS UART 8N1 pin loop, %0d request and %0d reply bytes",n,m);
    end
  endtask
  initial begin
    fd=$fopen("cases.txt","r");
    if(!fd || $fscanf(fd,"%d",total)!=1) $fatal(1,"missing inputs");
    repeat(24) @(negedge clk); rst_n=1;
    while(count<total) begin
      if($fscanf(fd,"%d %d %d",tag,n,m)!=3) $fatal(1,"bad case");
      for(i=0;i<n;i=i+1) if($fscanf(fd,"%d",frame[i])!=1) $fatal(1,"short request");
      for(i=0;i<m;i=i+1) if($fscanf(fd,"%d",reply[i])!=1) $fatal(1,"short reply");
      if(count==0) fork serial(); listen(); join
      for(i=0;i<n;i=i+1) begin
        valid=1; byte_in=frame[i]; @(negedge clk); valid=0;
        if(i<n-1) repeat(9) begin @(negedge clk); if(send) $fatal(1,"early reply"); end
      end
      for(j=0;j<m;j=j+1) begin
        k=0;
        while(!send && k<70000) begin @(negedge clk); k=k+1; end
        if(send!==1 || byte_out!==reply[j])
          $fatal(1,"id %0d reply[%0d] expected %02x got %02x strobe %b",tag,j,reply[j],byte_out,send);
        @(negedge clk);
      end
      repeat(15) begin @(negedge clk); if(send) $fatal(1,"extra output"); end
      count=count+1;
    end
    $display("PASS all %0d byte-level frames with variable UART backpressure",total);
    $finish;
  end
endmodule
`default_nettype wire
