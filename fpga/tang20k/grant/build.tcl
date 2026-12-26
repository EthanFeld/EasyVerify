set_device GW2AR-LV18QN88C8/I7 -device_version C
foreach src {ev_core.v tt_um_easyverify.v serial_engine.sv network.sv board.sv} {add_file $src}
add_file board.cst
add_file clock.sdc
set_option -top_module tang_grant
set_option -output_base_name grant
set_option -timing_driven 1
run all
