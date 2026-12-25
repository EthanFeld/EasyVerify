'use strict';
const path=require('node:path');
// Functional IHP gate simulation. Annotated delays have a separate flow.
module.exports = (netlist,libs) => [
  '-DGL_TEST','-DFUNCTIONAL','-DSIM',
  path.resolve(libs,'sg13cmos5l_io/verilog/sg13cmos5l_io.v'),
  path.resolve(libs,'sg13cmos5l_stdcell/verilog/sg13cmos5l_udp.v'),
  path.resolve(libs,'sg13cmos5l_stdcell/verilog/sg13cmos5l_stdcell.v'),
  path.resolve(netlist)
];
