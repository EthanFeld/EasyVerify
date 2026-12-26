'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {evaluate}=require('./project');
const output=dir=>path.resolve(dir,'out','easyverify');
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false});

function inside(dir,name) {
  const file=path.resolve(dir,name);
  const relative=path.relative(dir,file);
  if (path.isAbsolute(relative) || relative==='..' || relative.startsWith('..'+path.sep))
    throw Error('Source must stay in the project directory');
  return file;
}
function readProject(directory) {
  const dir=fs.realpathSync(directory);
  const read=name=>{
    if (path.isAbsolute(name)) throw Error('Expected a relative path');
    const file=fs.realpathSync(inside(dir,name));
    inside(dir,file);
    if (!fs.statSync(file).isFile()) throw Error(name+' must be a file');
    return fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
  };
  const raw=read('easyverify.json');
  try { return {project:JSON.parse(raw),read,dir}; }
  catch(e) { throw Error('easyverify.json — '+e.message); }
}

const marker='easyverify-generated-v1';
function render(result) {
  const {report,traces,files}=result;
  const data=JSON.stringify({report,traces}).replace(/</g,'\\u003c');
  const page=fs.readFileSync(path.join(__dirname,'viewer.html'),'utf8');
  files['index.html']=page.replace('/* DATA */',()=>data);
  files['manifest.json']=JSON.stringify({format:marker,files:Object.keys(files).sort()},null,2)+'\n';
  return files;
}
function safeLocation(dest) {
  for (const dir of [path.dirname(dest),dest]) {
    const s=stat(dir);
    if (s && !s.isDirectory()) throw Error('Expected an ordinary directory at '+dir);
  }
}
function readArtifact(dir,name) {
  const file=path.join(dir,name);
  if (!stat(file)?.isFile()) throw Error('Missing or non-regular build artifact '+name);
  return fs.readFileSync(file);
}
function ownedFiles(dest) {
  const files=fs.readdirSync(dest);
  if (!files.length) return files;
  const manifest=JSON.parse(readArtifact(dest,'manifest.json'));
  const allowed=/^(?:manifest\.json|report\.json|device\.json|index\.html|scenario-\d+\.vcd|(?:A|B|h\d+)\.(?:bin|lst|hex|ev))$/;
  if (manifest.format!==marker || !Array.isArray(manifest.files) ||
      files.some(f=>!allowed.test(f) || !stat(path.join(dest,f)).isFile() ||
        (f!=='manifest.json' && !manifest.files.includes(f))))
    throw Error('Unrecognized files in '+dest+'. Move them out before building.');
  return files;
}
function removeKnown(dir,names) {
  for (const name of names) fs.unlinkSync(path.join(dir,name));
  fs.rmdirSync(dir);
}

// Build in a sibling directory. Never reuse a stale device packet after an
// assertion failure, and never remove a file outside the managed set.
function publish(dest,files) {
  safeLocation(dest);
  const parent=path.dirname(dest);
  fs.mkdirSync(parent,{recursive:true});
  const old=stat(dest) ? ownedFiles(dest) : null;
  const stage=fs.mkdtempSync(path.join(parent,'.ev-stage-')), previous=stage+'-old';
  try {
    for (const [name,content] of Object.entries(files))
      fs.writeFileSync(path.join(stage,name),content,{flag:'wx'});
    if (old) fs.renameSync(dest,previous);
    try { fs.renameSync(stage,dest); }
    catch (e) {
      if (old) fs.renameSync(previous,dest);
      throw e;
    }
  } finally {
    if (stat(stage)) removeKnown(stage,fs.readdirSync(stage));
  }
  if (old) removeKnown(previous,old);
}
function runProject(directory='.') {
  const {project,read,dir}=readProject(directory);
  const result=evaluate(project,read), destination=output(dir);
  publish(destination,render(result));
  return {directory:destination,report:result.report};
}
function verifyProject(directory='.') {
  const {project,read,dir}=readProject(directory);
  const destination=output(dir);
  safeLocation(destination);
  const result=evaluate(project,read,name=>readArtifact(destination,name));
  const files=render(result);
  for (const [name,content] of Object.entries(files)) {
    if (!readArtifact(destination,name).equals(Buffer.from(content)))
      throw Error('Stale or altered '+name+'. Rebuild after reviewing project changes.');
  }
  const extra=fs.readdirSync(destination).filter(name=>!Object.hasOwn(files,name));
  if (extra.length) throw Error('Unexpected files in build directory: '+extra.join(', '));
  return {directory:destination,report:result.report};
}
module.exports={runProject,verifyProject};
