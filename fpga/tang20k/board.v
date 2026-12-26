`default_nettype none
module tang20(input wire clk27, input wire uart_rx, output wire uart_tx, output wire [5:0] led_n);
  wire clk,locked;
  wire [7:0] leds, probes;
  pll60 oscillator(.clock_in(clk27),.clock_out(clk),.locked(locked));
  reg [7:0] startup=0;
  always @(posedge clk) startup <= {startup[6:0],locked};
  experiment lab(.clk(clk),.rst_n(&startup),.led(leds),.probe(probes));
  monitor port(.clk(clk),.rst_n(&startup),.led(leds),.probe(probes),.rx(uart_rx),.tx(uart_tx));
  assign led_n=~{leds[7],leds[6],leds[5],leds[2:0]};
endmodule
`default_nettype wire
