# Run from the detached output directory created by build.ps1.
set_device GW2AR-LV18QN88C8/I7 -device_version C
foreach src {ev_core.v tt_um_easyverify.v probe.v pll.v board.v} {add_file $src}
if {[file exists monitor.v]} {add_file monitor.v}
add_file board.cst
add_file clock.sdc
set_option -top_module tang20
set_option -output_base_name easyverify
set_option -timing_driven 1
run all
