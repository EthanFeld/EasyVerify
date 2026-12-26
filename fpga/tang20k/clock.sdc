create_clock -name clk27 -period 37.037 [get_ports {clk27}]
create_generated_clock -name clk60 -source [get_ports {clk27}] -multiply_by 20 -divide_by 9 [get_pins {oscillator/pll/CLKOUT}]
