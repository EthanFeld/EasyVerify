'use strict';
const fs=require('node:fs');
const path=require('node:path');
const templates=['uart','spi','quorum','grant','prefix','ready'];
const defaults={format:'easyverify-project-v1',clockHz:60000000};

function starter(template='uart') {
  if (!templates.includes(template)) throw Error('Choose a template from '+templates.join(', '));
  const files={};
  function source(filename,example) {
    files[filename]=fs.readFileSync(path.join(__dirname,'..',example),'utf8');
    return filename;
  }
  const project={...defaults};
  if (template==='uart') {
    const tx=Buffer.from('EasyVerify\x00\xff','latin1').toString('hex'), zeros='00'.repeat(tx.length/2);
    project.lanes=[
      {source:source('tx.ev','protocols/serial/uart-tx-115200.ev'),tx,rx:'raw'},
      {source:source('rx.ev','protocols/serial/uart-rx-115200.ev'),tx:zeros,rx:'reverse8'}
    ];
    project.scenarios=[
      {name:'Loopback',inputs:[[0,8]],links:[{from:0,to:3,delay:3}],expect:[{rx:zeros},{rx:tx}]},
      {name:'Disconnected receiver',inputs:[[0,8]],expect:[{rx:zeros},{rx:'',fault:true}]}
    ];
  } else if (template==='spi') {
    const tx='a55a00ff';
    project.lanes=[{source:source('spi.ev','examples/spi.ev'),tx,rx:'raw'}];
    project.scenarios=[
      {name:'MOSI to MISO',links:[{from:0,to:3,delay:3}],expect:[{rx:tx}]},
      {name:'MISO held low',expect:[{rx:'00000000'}]}
    ];
  } else {
    project.cluster={protocol:template,depth:template==='quorum'?40:6,rows:64};
  }
  return {project,files};
}

function initProject(directory,template) {
  const {project,files}=starter(template);
  const dir=path.resolve(directory);
  fs.mkdirSync(dir,{recursive:true});
  if (fs.readdirSync(dir).length) throw Error('Choose a new or empty directory for init. '+dir+' already contains files.');
  for (const [name,data] of Object.entries({...files,'easyverify.json':JSON.stringify(project,null,2)+'\n'}))
    fs.writeFileSync(path.join(dir,name),data,{flag:'wx'});
  return dir;
}

module.exports={starter,templates,initProject};
