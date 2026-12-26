`default_nettype none
// Board-only instrumentation. Observe bus ownership and CHECK events
// without tapping either EasyVerify instance internally. 115200 8N1.
module monitor(input wire clk,rst_n,rx,input wire [7:0] led,probe, output wire tx);
  reg [15:0] host,device,interval;
  reg [7:0] corrupt;
  reg [31:0] count;
  reg [55:0] normal,bad_req,bad_reply;
  wire [55:0] measurement={corrupt,interval+16'd1,device,host};
  always @(posedge clk) begin
    if(!rst_n) begin
      host<=0; device<=0; corrupt<=0; interval<=0;
      normal<=0; bad_req<=0; bad_reply<=0; count<=0;
    end else if(probe[6]) begin
      case(led[4:3])
        0:normal<=measurement;
        1:bad_req<=measurement;
        2:bad_reply<=measurement;
        default: ;
      endcase
      count<=count+1; host<=0; device<=0; corrupt<=0; interval<=0;
    end else begin
      interval<=interval+1;
      if(probe[2]) host<=host+1;
      if(probe[3]) device<=device+1;
      if(probe[4] || probe[5]) corrupt<=corrupt+1;
    end
  end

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

  // EV20, echo, status, counter, three snapshots, bytewise XOR.
  reg [247:0] snapshot;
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
    end else if(valid) begin
      snapshot<={bad_reply,bad_req,normal,count,3'b101,led[6:5],led[2:0],token,32'h30325645};
      bytes_left<=32; checksum<=0;
    end
  end
endmodule
`default_nettype wire
