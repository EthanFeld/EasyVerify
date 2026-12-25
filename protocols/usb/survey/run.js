'use strict';

// Run from any directory. Each combination is a distinct source pair.
// Use the same compiler stages as ev.compact, but keep the length of a
// checked candidate even if it exceeds one lane's physical word limit.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {Worker, isMainThread, parentPort, workerData} = require('node:worker_threads');
const {transaction} = require('../index');
const {assemble} = require('../../../lib/isa');
const {reschedule} = require('../../../lib/reschedule');
const {quickCheck} = require('../../../lib/quick');
const filename = path.join(__dirname, 'results.csv');
const limit = 64;

function size(source) {
  const input = assemble(source);
  const {words, proof} = reschedule(input); // includes the detailed checker
  assert.deepEqual(quickCheck(input, words), proof);
  return words.length;
}

function survey(endpoint) {
  const rows = [];
  for (let address = 1; address <= 127; ++address) {
    const nak = transaction(address, endpoint);
    const data = transaction(address, endpoint, [255]);
    rows.push([endpoint, address, size(nak.host), size(nak.device),
                size(data.host), size(data.device)]);
  }
  return rows;
}

function worker(endpoints) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, {workerData:endpoints});
    w.once('message',resolve);
    w.once('error',reject);
    w.once('exit', code => { if (code) reject(Error('worker exited '+code)); });
  });
}

function summarize(rows, index, name) {
  const hosts = rows.map(r => r[index]), devices = rows.map(r => r[index+1]);
  const fitting = a => a.filter(n => n <= limit).length;
  const pairs = rows.filter(r => r[index] <= limit && r[index+1] <= limit);
  console.log(name + ' ('+rows.length+' tokens)');
  console.log('  host    '+fitting(hosts)+' fit, '+Math.min(...hosts)+'–'+Math.max(...hosts)+' words');
  console.log('  device  '+fitting(devices)+' fit, '+Math.min(...devices)+'–'+Math.max(...devices)+' words');
  console.log('  pair    '+pairs.length+' fit');
  console.log('  pairs by endpoint  '+[...new Set(rows.map(r => r[0]))]
    .map(e => pairs.filter(r => r[0] === e).length).join(' '));
}

async function main() {
  const start = performance.now();
  const args = process.argv.slice(2);
  if (args.length > 1 || args.length && !['--quick','--write'].includes(args[0]))
    throw Error('Usage: node protocols/usb/survey/run.js [--quick | --write]');
  const short = args[0] === '--quick';
  const endpoints = Array.from({length:short ? 1 : 15}, (_, i) => i+1);
  const n = Math.min(3, os.availableParallelism(), endpoints.length);
  const tasks = Array.from({length:n}, (_,i) => endpoints.filter(e => (e-1)%n === i));
  const rows = (await Promise.all(tasks.map(worker))).flat()
    .sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  assert.equal(rows.length, endpoints.length*127);
  const head = 'endpoint,address,nak_host,nak_device,data0_ff_host,data0_ff_device';
  const csv = [head, ...rows.map(r => r.join(','))].join('\n')+'\n';
  if (args[0] === '--write') fs.writeFileSync(filename,csv);
  else {
    const lines = fs.readFileSync(filename,'utf8').trimEnd().split(/\r?\n/);
    const actual = short ? lines.slice(0,128) : lines;
    assert.equal(csv, actual.join('\n')+'\n');
  }
  summarize(rows,2,'NAK');
  summarize(rows,4,'DATA0 FF');
  console.log('PASS '+4*rows.length+' checked images, '+n+' worker(s), '+
    ((performance.now()-start)/1000).toFixed(2)+' s');
}

if (isMainThread) main().catch(e => { console.error(e); process.exitCode=1; });
else parentPort.postMessage(workerData.flatMap(survey));
