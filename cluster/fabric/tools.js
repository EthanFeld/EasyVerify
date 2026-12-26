'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const env = {...process.env};
if (process.platform==='win32') {
  const key = Object.keys(env).find(k=>k.toLowerCase()==='path');
  const bin = env[key].split(';').find(p=>fs.existsSync(path.join(p,'yosys.exe')));
  if (bin) env[key]=[bin,path.resolve(bin,'../lib'),env[key]].join(';');
}

function work(name) {
  const base = path.join(root,'out',name);
  fs.mkdirSync(base,{recursive:true});
  const dir = fs.mkdtempSync(path.join(base,'run-'));
  console.log(name,'logs in',dir);
  return dir;
}

function copy(cwd,...files) {
  for (const file of files) {
    const from = file.endsWith('.v') ? path.join(root,'src') : __dirname;
    fs.copyFileSync(path.join(from,file),path.join(cwd,file));
  }
}

function run(cwd,command,...args) {
  try {
    return execFileSync(command,args,{
      cwd,env:command.startsWith('yosys')?env:process.env,
      windowsHide:true, encoding:'utf8',timeout:180000
    });
  } catch (e) {
    if (e.stdout) console.error(e.stdout);
    throw e;
  }
}
module.exports = {root,work,copy,run};
