set_device GW2AR-LV18QN88C8/I7 -device_version C
foreach src {ev_core.v tt_um_easyverify.v pll.v control.sv link.sv external.sv} {add_file $src}
add_file external.cst
add_file clock.sdc
set_option -top_module tang_usb_external
set_option -output_base_name external
set_option -timing_driven 1
run all
