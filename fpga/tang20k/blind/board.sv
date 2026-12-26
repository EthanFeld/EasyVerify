`default_nettype none
// UART host. The board receives every firmware byte and peer event at runtime.
module tang_blind(input wire clk27,input wire uart_rx,output wire uart_tx,output wire [5:0] led_n);
  wire clk,locked;
  wire rx=uart_rx;
  wire tx;
  assign uart_tx=tx;
  pll60 oscillator(.clock_in(clk27),.clock_out(clk),.locked(locked));
  reg [7:0] startup=0;
  always @(posedge clk) startup<={startup[6:0],locked};
  wire rst_n=&startup;





  reg [1:0] sync;
  reg [9:0] rwait;
  reg [3:0] rpos;
  reg [7:0] token;
  reg valid;
  always @(posedge clk) begin
    if(!rst_n) begin
      sync<=3; rwait<=0; rpos<=0; valid<=0; token<=0;
    end else begin
      sync<={sync[0],rx}; valid<=0;
      if (rpos==0) begin
        if (!sync[1]) begin rwait<=259; rpos<=1; end
      end else if(rwait!=0) rwait<=rwait-1;
      else begin
        rwait<=520; rpos<=rpos+1;
        if(rpos==1) begin if (sync[1]) rpos<=0; end
        else if(rpos==10) begin valid<=sync[1]; rpos<=0; end
        else token<={sync[1],token[7:1]};
      end
    end
  end


  wire [7:0] reply;
  wire send;
  reg [9:0] shifter;
  reg [9:0] delay;
  reg [3:0] remaining;
  wire tx_busy=remaining!=0;
  blind_bench lab(.clk(clk),.rst_n(rst_n),.byte_in(token),.valid(valid),
    .byte_out(reply),.send(send),.tx_busy(tx_busy));
  assign tx=shifter[0];
  reg [4:0] transactions;
  assign led_n=~{rst_n,transactions};
  always @(posedge clk) begin
    if(!rst_n) begin
      shifter<=10'h3ff; remaining<=0; delay<=0; transactions<=0;
    end else if(tx_busy) begin
      if (delay==0) begin
        shifter<={1'b1,shifter[9:1]}; remaining<=remaining-1; delay<=520;
      end else delay<=delay-1;
    end else if(send) begin
      shifter<={1'b1,reply,1'b0};
      remaining<=10; delay<=520; transactions<=transactions+1'b1;
    end
  end
endmodule
`default_nettype wire
