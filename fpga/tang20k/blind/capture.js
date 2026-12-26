'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const now = () => new Date().toISOString();
  const hex = bytes => Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  const settings = {baudRate:115200,dataBits:8,stopBits:1,parity:'none',flowControl:'none'};
  const filters = [{usbVendorId:0x0403,usbProductId:0x6010}];
  const clockHz = 60000000;
  const cells = [];
  let log = {image:'EVB',clockHz,settings,started:now(),records:[],errors:[]};
  let port, reader, writer, pauseRequested = false;
  let completed = 0;

  function status(text, error=false) {
    $('status').textContent = text;
    $('status').className = error ? 'error' : '';
  }
  function enable(...ids) {
    for (const id of ['open','run','pause','close','save','resume']) {
      $(id).disabled = !ids.includes(id);
    }
  }
  function count() {
    const text = completed+' / '+vectors.length+' matched';
    $('count').textContent = text;
    $('board').setAttribute('aria-label',text);
  }
  function mark(v, state) {
    cells[v.id].className = 'cell '+state;
    cells[v.id].title = v.id+' · '+v.name+' · '+state;
  }
  function display(row,v) {
    $('label').textContent = (row.kind==='ping'?'Ping':'Case '+v.id)+' · '+v.name+
      ' · '+row.roundTripMs.toFixed(1)+' ms';
    $('packet').textContent = 'TX '+hex(v.txBytes)+'\nRX '+(row.raw || '(no bytes)');
  }
  function frameLength(bytes) {
    const size = 10+3*bytes[8];
    if (size>394) throw Error('Reply length '+size+' exceeds 394 bytes');
    return size;
  }
  function verifyBundle() {
    if (typeof vectors==='undefined' || !Array.isArray(vectors) || vectors.length!==154)
      throw Error('Missing EVB vectors. Keep vectors-browser.js beside this page.');
    for (const [i,v] of vectors.entries()) {
      const valid = bytes => bytes.length>0 &&
        bytes.every(b=>Number.isInteger(b) && b>=0 && b<=255) &&
        bytes.reduce((a,b)=>a^b,0)===0;
      if (i!==v.id || !valid(v.txBytes) || !valid(v.expected) ||
          v.expected.length<10 || v.expected.length!==frameLength(v.expected) ||
          hex(v.expected.slice(0,3))!=='455642')
        throw Error('Invalid EVB vector '+i);
    }
  }

  // A record is created before writing. On any failure retain exactly the
  // observed bytes, including a partial reply or a surplus in the last read.
  async function poll(kind, v) {
    const raw = [];
    const row = {kind,input:v.id,started:now(),ok:false};
    log.records.push(row);
    const start = performance.now();
    let timer;
    try {
      const deadline = new Promise((_,reject)=>{
        timer = setTimeout(()=>reject(Error('No complete reply in 4 seconds')),4000);
      });
      await Promise.race([writer.write(Uint8Array.from(v.txBytes)),deadline]);
      let target = 9;
      while (raw.length<target) {
        const {done,value} = await Promise.race([reader.read(),deadline]);
        if (done) throw Error('Serial port closed during reply');
        for (const b of value) raw.push(b);
        if (raw.length>=9) target = frameLength(raw);
      }
      if (raw.length!==target || raw.length!==v.expected.length)
        throw Error('Received '+raw.length+' bytes, frame declares '+target+
          ', expected '+v.expected.length);
      const at = raw.findIndex((b,i)=>b!==v.expected[i]);
      if (at!==-1) throw Error('Mismatch at byte '+at+' (received '+hex([raw[at]])+
        ', expected '+hex([v.expected[at]])+')');
      row.ok = true;
    } finally {
      clearTimeout(timer);
      row.raw = hex(raw);
      row.finished = now();
      row.roundTripMs = performance.now()-start;
      display(row,v);
    }
  }
  async function disconnect() {
    const r=reader, w=writer, p=port;
    reader=writer=port=null;
    try { await r?.cancel(); } catch {}
    try { r?.releaseLock(); } catch {}
    try { w?.releaseLock(); } catch {}
    try { await p?.close(); } catch {}
  }
  async function stop(e) {
    const detail = String(e.message || e);
    log.errors.push(detail);
    const row = log.records.at(-1);
    let stage = 'Connection';
    if (row && !row.ok) {
      stage = row.kind==='ping' ? 'Ping' : 'Case '+row.input;
      if (row.kind==='case') mark(vectors[row.input],'fail');
    }
    status(stage+' stopped. '+detail+'. Save the partial JSON.',true);
    enable('save');
    await disconnect();
  }
  function ready(message) {
    $('run').textContent = completed ? 'Continue' : 'Run all';
    status(message);
    enable('run','save','close');
  }

  $('open').onclick = async () => {
    enable();
    try {
      port = await navigator.serial.requestPort({filters});
    } catch (e) {
      if (e.name!=='NotFoundError') return stop(e);
      status('No port chosen. Select the debugger’s UART interface B.');
      return log.records.length ? enable('open','save') : enable('open','resume');
    }
    try {
      log.usb = port.getInfo();
      await port.open(settings);
      reader = port.readable.getReader();
      writer = port.writable.getWriter();
      if (!log.records.length) {
        status('Reading the EVB ping…');
        await poll('ping',vectors[0]);
        ready('Ping matched. Run all 154 cases, starting with case 0.');
      } else {
        ready('Checkpoint loaded. Continue at case '+completed+'.');
      }
    } catch (e) { await stop(e); }
  };
  $('run').onclick = async () => {
    pauseRequested = false;
    enable('pause');
    try {
      while (completed<vectors.length) {
        const v = vectors[completed];
        mark(v,'waiting');
        status('Case '+v.id+' · '+v.name);
        await poll('case',v);
        mark(v,'ok');
        completed++;
        count();
        if (pauseRequested && completed<vectors.length)
          return ready('Paused after case '+v.id+'. Save a checkpoint or continue.');
      }
      log.finished = now();
      status('All 154 responses matched. Save the complete JSON for independent verification.');
      enable('save','close');
    } catch (e) { await stop(e); }
  };
  $('pause').onclick = () => {
    pauseRequested = true;
    enable();
    status('Pausing after the current reply…');
  };
  $('close').onclick = async () => {
    enable('save');
    await disconnect();
    status('Disconnected. Save the '+(log.finished?'complete capture.':'checkpoint before reloading.'));
  };
  $('save').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(log,null,2)],{type:'application/json'}));
    a.download = 'EVB-'+now().replace(/\D/g,'')+'.json';
    a.click();
    $('file').textContent = a.download;
    setTimeout(()=>URL.revokeObjectURL(a.href),12000);
  };

  // Only an uninterrupted prefix with one clean ping can be imported.
  function validatePrefix(saved) {
    if (saved.image!=='EVB' || saved.clockHz!==clockHz || saved.finished ||
        !Number.isFinite(Date.parse(saved.started)) ||
        !Array.isArray(saved.records) || !saved.records.length || saved.records.length>vectors.length ||
        !Array.isArray(saved.errors) || saved.errors.length ||
        Object.entries(settings).some(([k,v])=>saved.settings?.[k]!==v))
      throw Error('Choose a clean, incomplete EVB capture with matching serial settings.');
    for (const [i,r] of saved.records.entries()) {
      const id = i===0 ? 0 : i-1;
      if (r.kind!==(i===0?'ping':'case') || r.input!==id || r.ok!==true ||
          r.raw!==hex(vectors[id].expected) || !Number.isFinite(r.roundTripMs) ||
          r.roundTripMs<0 || !Number.isFinite(Date.parse(r.started)) ||
          !Number.isFinite(Date.parse(r.finished)))
        throw Error('Checkpoint record '+i+' is incomplete or differs from this vector set.');
    }
  }
  $('resume').onchange = async () => {
    const file = $('resume').files[0];
    if (!file) return;
    enable();
    try {
      const saved = JSON.parse(await file.text());
      validatePrefix(saved);
      log = saved;
      completed = log.records.length-1;
      for (let i=0;i<completed;i++) mark(vectors[i],'ok');
      count();
      const row = log.records.at(-1);
      display(row,vectors[row.input]);
      $('open').textContent = 'Reconnect';
      status('Validated the original ping and '+completed+' cases. Connect to the same board.');
      enable('open','save');
    } catch (e) {
      $('resume').value = '';
      status(e.message,true);
      enable('open','resume');
    }
  };
  try {
    verifyBundle();
    for (const v of vectors) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.title = v.id+' · '+v.name;
      cells.push(cell);
      $('board').append(cell);
    }
    if (!navigator.serial) throw Error('Web Serial is unavailable. Use desktop Chrome in a secure context.');
    status('Choose the debugger’s UART interface B, then confirm the ping.');
    enable('open','resume');
  } catch (e) { status(e.message,true); }
})();
