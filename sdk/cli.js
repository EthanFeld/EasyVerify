'use strict';
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {parseArgs}=require('node:util');
const sdk=require('./index');

const help=`EasyVerify  •  compiler, simulator and binary verification

  node ev.js init DIR [--template uart|spi|quorum|grant|prefix|ready]
  node ev.js run [DIR]                 Build and test a project
  node ev.js verify [DIR]              Recheck the saved files without writing
  node ev.js prove SOURCE.ev [IMAGE.bin]  Prove translation and core refinement
  node ev.js demo [--contract FILE]    Follow one SPI specification through CMOS5L gates
                  [--source FILE] [--image FILE] [--cells DIR] [--check]
                  [--netlist FILE] [--netlist-sha256 SHA256]
  node ev.js demo --routed --check     Prove the frozen layout and compare all recorded pins
  node ev.js demo --replay             Check the saved SPI proofs and traces without a PDK
  node ev.js inspect FILE [--lane A|B] [--clock-hz HZ]
  node ev.js doctor                    Check local tools

Use --json with the commands above for machine-readable results.
Inspect accepts .ev, .bin and .hex files. Omit --lane for single mode.
A project contains easyverify.json. Open out/easyverify/index.html after a run.

Individual compiler commands
  node ev.js compact|build SOURCE.ev [OUTPUT-STEM]
  node ev.js check|quick SOURCE.ev IMAGE.hex
  node ev.js tune CONTRACT.json [OUTPUT-STEM]`;

function doctor() {
  const env={...process.env};
  const python=[process.env.PYTHON,'python3','python'].filter(Boolean);
  if (process.platform==='win32') {
    // OSS CAD Suite needs its sibling DLL directory for Yosys on Windows.
    const fs=require('node:fs');
    const key=Object.keys(env).find(k=>k.toLowerCase()==='path');
    const bin=env[key]?.split(';').find(p=>p && fs.existsSync(path.join(p,'yosys.exe')));
    if (bin) {
      const lib=path.resolve(bin,'../lib');
      env[key]=[bin,lib,env[key]].join(';');
      python.push(path.join(lib,'python3.exe'));
    }
  }
  const tools=[['iverilog','-V'],['vvp','-V'],['yosys','-V'],['z3','--version'],
    ['Python','--version',python]];
  const optional=tools.map(([name,arg,choices=[name]])=>{
    for (const command of choices) {
      const run=spawnSync(command,[arg],{env:name==='yosys' ? env : process.env,
        encoding:'utf8',timeout:5000,windowsHide:true});
      if (run.status===0) return {name,available:true,command,
        version:(run.stdout+'\n'+run.stderr).trim().split(/\r?\n/)[0]};
    }
    return {name,available:false,version:null};
  });
  const {project,files}=sdk.starter('spi');
  const {report}=sdk.evaluate(project,key=>files[key]);
  return {ok:report.ok,node:process.version,check:'SPI compilation, equivalence and loopback',optional};
}

const pins=xs=>xs.length ? xs.map(x=>'P'+x).join(', ') : 'none';
function describe(p) {
  const {halt,timeout}=p.timing;
  const range=x=>x.minCycles===x.maxCycles ? String(x.minCycles) :
    x.minCycles+'..'+(x.maxCycles??'unbounded');
  return [p.words+'/64 words · reads '+pins(p.pins.read)+' · drives '+pins(p.pins.drive),
    '  HALT '+range(halt)+' clocks'+(timeout?' · possible timeout '+range(timeout)+' clocks':''),
    ...p.warnings.map(w=>'  '+w.code+' (PC '+w.pcs.join(', ')+') '+w.message)].join('\n');
}

function describeReport({report:r,directory},command) {
  const lines=[(r.ok?'PASS':'FAIL')+'  '+command+'  ·  '+r.clockHz+' Hz'];
  if (r.kind==='device') {
    r.programs.forEach((p,i)=>lines.push('Lane '+(i?'B':'A')+' · '+p.source+' · '+p.expanded+
      ' source words → '+describe(p.analysis)));
    for (const [i,s] of r.scenarios.entries()) {
      lines.push('  '+(s.errors.length?'FAIL':'PASS')+'  '+s.name+' · '+s.cycles+' clocks'+
        (s.expected?'':' · no RX assertions'));
      s.lanes.forEach((lane,j)=>lines.push('    '+(j?'B':'A')+'  RX '+(lane.decoded||'(empty)')+
        (lane.fault?' · WAIT timeout at row '+lane.row+' PC '+lane.pc:'')));
      if (s.traceTruncated) lines.push('    Trace '+(i+1)+' truncated. No VCD emitted.');
    }
    if (r.ok) lines.push('Host packet  '+path.join(directory,'device.json'));
  } else {
    const p=r.proof;
    lines.push(r.protocol+' · '+p.nodes.toLocaleString('en-US')+' nodes · '+p.rows+' rows · '+
        p.period+' clocks per row',p.rolesChecked+' images · '+p.localCases+' local cases · '+
        p.linksChecked+' link contracts · '+p.clusterTicksUpperBound+' clocks maximum');
    if (r.trial) lines.push('Compressed replay · '+r.trial.singleVoteVetoes+' single-vote vetoes passed');
  }
  lines.push(...r.errors,'Report  '+path.join(directory,'index.html'));
  return lines.join('\n');
}

function main([command,...args]) {
  const json=args.includes('--json');
  try {
    if (!command || ['-h','--help','help'].includes(command) || args.includes('--help'))
      return console.log(help);
    if (command==='demo') return require('../formal/chain').cli(args);
    const options={json:{type:'boolean'}};
    if (command==='init') options.template={type:'string'};
    if (command==='inspect') {
      options.lane={type:'string'};
      options['clock-hz']={type:'string'};
    }
    const {values,positionals}=parseArgs({args,options,allowPositionals:true,strict:true});
    const [file]=positionals;
    if (positionals.length>(command==='prove'?2:1) || (['init','inspect','prove'].includes(command) && !file) ||
        (command==='doctor' && file)) throw Error('Check command arguments with node ev.js --help');
    let result,message;
    if (command==='init') {
      const template=values.template??'uart';
      const directory=sdk.initProject(file,template);
      result={ok:true,template,directory};
      message='Created '+template+' project in '+directory+'\nNext  node ev.js run "'+file+'"';
    } else if (command==='prove') {
      result=require('../formal/translation/prove').certify(positionals);
      const {expanded,words,obligations}=result.images[0];
      message='PASS  '+expanded+' source instructions to '+words+' words, '+obligations+
        ' graph intervals\nPASS  '+result.coreStateBits+' core state bits and public loader replay\nProof files  '+result.dir;
    } else if (command==='doctor') {
      result=doctor();
      message=[(result.ok?'PASS':'FAIL')+'  Node '+result.node+' · '+result.check,'Optional tools',
        ...result.optional.map(t=>'  '+(t.command||t.name)+'  '+(t.version||'unavailable on PATH'))].join('\n');
    } else if (command==='inspect') {
      const paired=values.lane!==undefined;
      if (paired && !['A','B'].includes(values.lane)) throw Error('--lane must be A or B');
      const clockHz=Number(values['clock-hz']??60000000);
      if (!Number.isInteger(clockHz) || clockHz<1 || clockHz>0xffffffff) throw Error('Invalid clock frequency');
      const words=sdk.readImage(file);
      const analysis=sdk.analyze(words,{paired,lane:Number(values.lane==='B'),clockHz});
      result={ok:true,file,analysis,listing:sdk.listing(words)};
      message=file+' · '+(paired?'lane '+values.lane:'single')+' · '+clockHz+' Hz\n'+
        describe(analysis)+'\n'+result.listing;
    } else if (command==='run' || command==='verify') {
      const run=(command==='run' ? sdk.runProject : sdk.verifyProject)(file);
      result={ok:run.report.ok,...run};
      message=describeReport(run,command);
    } else throw Error('Unknown command '+command+'. See node ev.js --help');
    console.log(json ? JSON.stringify(result) : message);
    if (!result.ok) process.exitCode=1;
  } catch(e) {
    if (json) console.log(JSON.stringify({ok:false,error:e.message}));
    else console.error('EasyVerify · '+e.message);
    process.exitCode=1;
  }
}
module.exports={main};
