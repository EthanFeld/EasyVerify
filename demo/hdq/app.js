const $ = id => document.getElementById(id);
const hex = n => '0x' + n.toString(16).toUpperCase().padStart(2, '0');
const picks = {
  example: 0,
  latest: cases.findIndex(c => c.gaps[0] === 320 && !c.fault),
  late: cases.findIndex(c => c.gaps[0] === 321),
  legal: cases.findIndex(c => c.widths[0] === 145 && !c.fault),
  long: cases.findIndex(c => c.widths[0] === 146 && c.fault),
  recover: cases.findIndex(c => c.name.startsWith('recover-long-0-')),
  proof: cases.length - 1
};
let which, current, tick, left, right, detail;
const names = ['First', 'Repair', '74-tick'];
const colors = ['#88c4ff', '#61e2bd', '#ffbc9c'];
const clamp = n => Math.min(current.end, Math.max(0, n));

function level(lane, time) {
  let value = Number(lane === 2);
  for (const t of current.edges[lane]) {
    if (t > time) break;
    value ^= 1;
  }
  return value;
}

function draw(time, center = true) {
  tick = clamp(time);
  const span = detail ? 24 : current.end;
  if (center || tick < left || tick > right) {
    left = Math.max(0, Math.min(current.end - span, tick - span / 2));
    right = left + span;
  }
  $('cursor').textContent = 'Tick ' + tick;
  $('slider').value = tick;
  $('zoom').setAttribute('aria-pressed', String(detail));
  $('full').setAttribute('aria-pressed', String(!detail));
  $('axis').innerHTML = [left, left + Math.floor(span / 2), right].map(t => '<span>' + t + '</span>').join('');
  const x = t => (t - left) * 1000 / span;
  let lines = '', labels = '';
  for (let i = 0; i <= 12; ++i) {
    lines += '<path stroke="#203948" d="M' + (1000 * i / 12) + ' 0v150"/>';
  }
  for (const [j, label] of ['Host', 'Peer', 'Core P0'].entries()) {
    const value = level(j, tick);
    const state = j === 2 ? value : value ? '0' : 'Z';
    labels += '<div style="color:' + colors[j] + '">' + label + '<b>' + state + '</b></div>';
    let low = level(j, left) ^ Number(j === 2);
    const y = () => j * 50 + 13 + 24 * low;
    let d = 'M0 ' + y();
    for (const t of current.edges[j]) {
      if (t <= left || t > right) continue;
      low ^= 1;
      d += 'H' + x(t) + 'V' + y();
    }
    lines += '<path d="' + d + 'H1000" stroke="' + colors[j] +
      '" stroke-width="2" vector-effect="non-scaling-stroke" fill="none"/>';
  }
  $('lanes').innerHTML = labels;
  $('scope').setAttribute('viewBox', '0 0 1000 150');
  $('scope').innerHTML = lines + '<path d="M' + x(tick) +
    ' 0v150" stroke="#ffda77" stroke-width="2" vector-effect="non-scaling-stroke"/>';
  $('register').textContent = 'RX at ' + tick + ' · ' + current.runs.map((r, i) => {
    const rx = r.changes.findLast(([at]) => at <= tick)[1];
    return names[i] + ' ' + (tick > r.last ? 'ended' : hex(rx));
  }).join(' · ');
}

function row(label, status, time, rx, pass) {
  const verdict = pass === undefined ? '—' : pass ? 'Pass' : 'Fail';
  return '<tr><th>' + label + '</th><td>' + status + '</td><td><button data-at="' + time +
    '">' + time + '</button></td><td>' + hex(rx) + '</td><td class="' +
    (pass === undefined ? '' : pass ? 'good' : 'bad') + '">' + verdict + '</td></tr>';
}

function story(c) {
  if (which === picks.proof) return [1998,
    'The peer pulls low at 1850. The core sees it at 1853. The 74-tick control starts listening at 1854, so it checks for release at 1999, one tick late. The repair times out at 1998 while the core still sees low.'];
  if (!which) return [1781,
    'The first program accepts a false start at 1781 and checks for release 145 ticks later, at 1926. The real reply holds the core input low from 1863 through 1982, so the check fails. The repair starts receiving at 1863 and halts at 3513.'];
  if (c.name.startsWith('recover-')) return [c.end,
    'This read follows ' + cases[which - 1].name + ' in the trial order. The peer returns to idle before the new RUN. The repaired image reads ' + hex(c.data) + ' and returns the bit-reversed byte ' + hex(c.rx) + '.'];
  if (c.fault) {
    const i = c.gaps.findIndex((g, k) => g < 0 || g > (k ? 250 : 320) || c.widths[k] < 0 || c.widths[k] > 145);
    const w = c.widths[i], g = c.gaps[i];
    if (w === 146 || w < 0) return [c.end,
      'Bit ' + i + ' stays low ' + (w < 0 ? 'indefinitely' : 'for 146 ticks') +
      '. The core still sees low 145 ticks after the fall. The required timeout includes this zero in RX.'];
    return [c.end, 'Bit ' + i + (g < 0 ? ' never falls.' : ' falls after ' + g +
      ' ticks. The core sees it at ' + (c.end + 1) + ', one tick late.') +
      ' At ' + c.end + ' the receiver must time out ' + (i ? 'and keep only the prefix in RX.' : 'with RX still zero.')];
  }
  const seen = 1663 + c.gaps[0];
  if (which === picks.legal) return [seen + 145, 'A 145-tick zero is valid. P0 goes high exactly at the release check on tick ' +
    (seen + 145) + ', so the receiver must keep reading.'];
  return [seen, 'The first fall arrives ' + c.gaps[0] + ' ticks after the last command fall. The core sees it at ' + seen +
    (seen === 1983 ? ', exactly on the deadline.' : '.') +
    ' The receiver must halt 250 ticks after the eighth synchronized fall.'];
}

function select(index) {
  which = (index + cases.length) % cases.length;
  current = cases[which];
  const c = current;
  $('case').value = which;
  for (const [id, i] of Object.entries(picks)) $(id).setAttribute('aria-pressed', String(i === which));
  $('title').textContent = which === picks.proof ? 'Post-trial counterexample' : which ? 'Held-out case ' + which + ' of 400' : 'Public example';
  $('meta').textContent = 'Address ' + hex(c.address) + ' · TX ' + hex(c.tx) + ' · Planned reply ' + hex(c.data);
  $('results').innerHTML = row('Expected', c.fault ? 'Timeout' : 'HALT', c.end, c.rx) +
    c.runs.map((r, i) => row(names[i], r.status, r.last, r.changes.at(-1)[1], r.pass)).join('');
  const [focus, text] = story(c);
  $('finding').textContent = text;
  const marks = [[1781, 'False start'], [1783, 'Release seen'], [1820, 'Repair waits']];
  if (c.gaps[0] >= 0 && c.gaps[0] <= 320) marks.push([1663 + c.gaps[0], 'Reply seen']);
  if (!which) marks.push([1926, 'False timeout']);
  marks.push([c.end, c.fault ? 'Timeout due' : 'HALT due']);
  if (!marks.some(([t]) => t === focus)) marks.push([focus, 'Check release']);
  $('jumps').innerHTML = marks.sort(([a], [b]) => a - b).map(([time, label]) =>
    '<button data-at="' + time + '">' + time + ' · ' + label + '</button>').join('');
  $('slider').max = c.end;
  detail = true;
  draw(focus);
}

$('case').innerHTML = cases.map((c, i) => '<option value="' + i + '">' +
  (i === picks.proof ? 'Extra' : String(i).padStart(3, '0')) + ' · ' + c.name + '</option>').join('');
$('case').onchange = () => select(Number($('case').value));
for (const [id, i] of Object.entries(picks)) $(id).onclick = () => select(i);
$('witness').onclick = () => { select(picks.proof); $('proof').scrollIntoView({ block: 'center' }); };
$('prev').onclick = () => select(which - 1);
$('next').onclick = () => select(which + 1);
$('zoom').onclick = () => { detail = true; draw(tick); };
$('full').onclick = () => { detail = false; draw(tick); };
$('back').onclick = () => draw(tick - 1, false);
$('forward').onclick = () => draw(tick + 1, false);
$('slider').oninput = () => draw(Number($('slider').value));
$('scope').onclick = e => {
  const box = $('scope').getBoundingClientRect();
  draw(Math.round(left + (right - left) * (e.clientX - box.left) / box.width), false);
};
$('jumps').onclick = $('results').onclick = e => {
  if (e.target.dataset.at) { detail = true; draw(Number(e.target.dataset.at)); }
};
select(0);
