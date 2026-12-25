'use strict';
const path = require('node:path');

// Preserve the names and digests in both historical manifests. Only
// the hardware replay inputs moved when the live engine gained chaining.
const archived = new Set(['../rtl/ev_core.v','../test/tb_compare.v','../test/cosim.js']);
module.exports = name => archived.has(name)
  ? path.join(__dirname,'frozen',name.slice(3))
  : path.resolve(__dirname,name);
