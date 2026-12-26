'use strict';
const {compact,build}=require('../ev');
const {assemble,listing}=require('../lib/isa');
const {check}=require('../lib/check');
const {readImage,pack,unpack}=require('./codec');
const {analyze,validateImage}=require('./analyze');
const {simulate,vcd}=require('./simulate');
const {starter,initProject,templates}=require('./templates');
const {evaluate}=require('./project');
const {runProject,verifyProject}=require('./files');

module.exports={assemble,build,compact,check,listing,pack,unpack,readImage,analyze,validateImage,
  simulate,vcd,templates,starter,initProject,evaluate,runProject,verifyProject};
