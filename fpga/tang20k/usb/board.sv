`default_nettype none
// Self-contained bench. No D+/D- signals leave this top.
module tang_usb(input wire clk27,input wire uart_rx,output wire uart_tx,output wire [5:0] led_n);
  wire clk,locked,busy,configured,ready;
  wire rx=uart_rx;
  wire tx;
  assign uart_tx=tx;
  pll60 oscillator(.clock_in(clk27),.clock_out(clk),.locked(locked));
  reg [7:0] startup=0;
  always @(posedge clk) startup<={startup[6:0],locked};
  wire rst_n=&startup;
  wire [6:0] ordinal,address;
  wire [159:0] data;
  reg [7:0] read_cmd;
  reg fetch;
  assign led_n=~{ready,busy,configured,address[2:0]};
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


  // FF starts a new experiment, 00..70 read individual observations.
  // The serial shifter has already received the complete byte before valid.
  usb_bench lab(clk,rst_n,valid && token==255,token[6:0],data,
    ready,busy,configured,address,ordinal);
  always @(posedge clk) begin
    fetch<=rst_n && valid;
    if(valid) read_cmd<=token;
  end
  reg [199:0] snapshot;
  reg [7:0] checksum;
  reg [9:0] shifter;
  reg [9:0] delay;
  reg [3:0] remaining;
  reg [5:0] bytes_left;
  assign tx=shifter[0];
  always @(posedge clk) begin
    if(!rst_n) begin
      shifter<=10'h3ff; remaining<=0; delay<=0; bytes_left<=0;
      checksum<=0; snapshot<=0;
    end else if (remaining!=0) begin
      if (delay==0) begin
        shifter<={1'b1,shifter[9:1]}; remaining<=remaining-1; delay<=520;
      end else delay<=delay-1;
    end else if(bytes_left!=0) begin
      shifter<={1'b1,bytes_left==1 ? checksum:snapshot[7:0],1'b0};
      remaining<=10; delay<=520; bytes_left<=bytes_left-1;
      checksum<=checksum^snapshot[7:0]; snapshot<=snapshot>>8;
    end else if(fetch) begin
      snapshot<={data,6'b0,busy,ready,read_cmd,24'h555645};
      bytes_left<=26; checksum<=0;
    end
  end
endmodule
`default_nettype wire

