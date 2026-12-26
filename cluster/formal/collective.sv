`default_nettype none

// From a sender's registered value after edge t, the other core consumes
// synced at edge t+3, or a later tap if the link adds transport delay.
module ev_link(input wire clk, line, input wire [1:0] delay,
               input wire late, output wire pin);
  `include "timing.vh"
  reg meta, synced, d4, d5, d6, d7;
  always @(posedge clk) begin
    meta <= line;
    synced <= meta;
    d4 <= synced;
    d5 <= d4;
    d6 <= d5;
    d7 <= d6;
  end
  assign pin = late ? (MAX_DELAY==6 ? d7 : d6) :
               delay==0 ? synced : delay==1 ? d4 :
               (MAX_DELAY==6 && delay==3) ? d6 : d5;
endmodule

module ev_node #(parameter ROOT=0) (
    input wire clk, input wire [7:0] cycle, launch, payload,
    input wire [3:0] pins, input wire expected,
    output wire [3:0] value, oe, output wire [7:0] rx,
    output wire ok
);
  `include "images.vh"
  `include "timing.vh"
  localparam WORDS = ROOT ? ROOT_WORDS : LEAF_WORDS;
  wire [5:0] pc;
  wire running, done, fault, retire;
  ev_core #(.ROOT_IMAGE(ROOT)) chip(.clk(clk), .rst_n(cycle!=0),
    .wr(1'b0), .wr_addr(6'b0), .wr_data(32'b0),
    .start(cycle==launch), .chain(1'b0), .tx(payload), .pins(pins),
    .value(value), .oe(oe), .rx(rx), .pc(pc), .running(running),
    .done(done), .fault(fault), .retire(retire));

  // start takes effect on the launch edge. After the next edge we see
  // tick 0. HALT retires at tick ROW-1 and its result must then persist.
  wire [7:0] tick = cycle - launch - 2;
  wire drive = ROOT ? tick>=SLOT && tick<SLOT+WIDTH : tick<WIDTH;
  wire [3:0] mask = ROOT ? 4'b0110 : 4'b0001;
  wire active = cycle>launch && cycle<launch+ROW+1;
  assign ok = cycle==0 || (
    !fault && running==active && done==(cycle>=launch+ROW+1) &&
    retire==(cycle==launch+ROW) && (!running || pc<WORDS) &&
    oe==(drive ? mask : 0) &&
    (!drive || (value & mask)==(expected ? mask : 0)));
endmodule

module collective(
    input wire clk, input wire [7:0] a, b, root_data, delay,
    input wire [1:0] idle, a_phase, b_phase, input wire late,
    output wire ok, mismatch, expected,
    output wire [7:0] a_result, b_result,
    output reg [7:0] x, y, launch_a, launch_b
);
  `include "config.vh"
  `include "timing.vh"
  reg [7:0] cycle=0;
  always @(posedge clk) begin
    cycle <= cycle+1'b1;
    if(cycle==0) begin
      x <= a;
      y <= b;
      launch_a <= START + (a_phase==3 ? 1 : a_phase);
      launch_b <= START + (b_phase==3 ? 1 : b_phase);
    end
  end

  wire [3:0] av, ao, bv, bo, rv, ro;
  wire [7:0] ignored;
  wire a_ok, b_ok, r_ok, a_in, b_in, left, right;
  wire line_a = ao[0] ? av[0] : ro[1] ? rv[1] : idle[0];
  wire line_b = bo[0] ? bv[0] : ro[2] ? rv[2] : idle[1];
  ev_link up_a(clk,line_a,delay[1:0],late,left);
  ev_link up_b(clk,line_b,delay[3:2],1'b0,right);
  ev_link down_a(clk,line_a,delay[5:4],1'b0,a_in);
  ev_link down_b(clk,line_b,delay[7:6],1'b0,b_in);
  ev_node l(clk,cycle,launch_a,x,{3'b0,a_in},x[0],av,ao,a_result,a_ok);
  ev_node r(clk,cycle,launch_b,y,{3'b0,b_in},y[0],bv,bo,b_result,b_ok);
  ev_node #(.ROOT(1)) root(clk,cycle,START+8'd1,root_data,
      {1'b0,right,left,1'b0},expected,rv,ro,ignored,r_ok);

  wire conflict = cycle!=0 && ((ao[0] && ro[1]) || (bo[0] && ro[2]));
  reg failed=0;
  wire safe = !conflict && a_ok && b_ok && r_ok;
  always @(posedge clk) failed <= failed || !safe;
  wire finish = cycle==START+ROW+3;
  assign mismatch = finish && (a_result!={7'b0,expected} || b_result!={7'b0,expected});
  assign ok = finish && !failed && safe && !mismatch;
endmodule
`default_nettype wire
