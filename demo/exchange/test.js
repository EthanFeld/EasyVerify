assert.equal(t,33);
assert.equal(chosen,33);
assert.equal($('status').textContent,'Same price, new pair');
$('jump').onclick();
assert.equal(t,34);
$('stress').onclick();
assert.equal(t,24);
assert.match($('why').textContent,/No cross/);
$('next').onclick();
assert.equal(t,25);
assert.notEqual(current().price,null);
$('prev').onclick();
assert.equal(t,24);
$('scrub').oninput({target:{value:'64'}});
assert.equal(t,63);
$('reset').onclick();
assert.equal(mode,'shock');
assert.equal(t,33);
for(const key of Object.keys(D.runs))for(const r of D.runs[key]){
  seek(r.t,key);
  assert.equal(($('grid').innerHTML.match(/ hit"/g)||[]).length,r.price===null?0:2);
  assert.equal(($('grid').innerHTML.match(/data-id=/g)||[]).length,64);
  for(let i=0;i<64;i++){
    const q=inspect(r,i);
    assert(q.panel.includes(tag(i)));
    assert(!/undefined|NaN/.test(q.panel+q.listing));
    assert.match(q.listing,/t383 +\d+ +c0000000 +halt$/);
  }
}
for(const p of D.profiles){
  $('depth').value=p.depth;
  $('depth').oninput();
  assert.equal($('population').textContent,fmt(p.bots)+' bots');
  assert.match($('time').textContent,new RegExp('^'+p.period+' clocks'));
}
console.log('PASS 192 auctions, stress recovery, all PC traces and 14 schedules');
