'use strict';
// A compact data-derived figure for GitHub's script-free Markdown view.
module.exports=({runs:{base,shock},names,diffs,prices})=>{
  const x=t=>56+16*t;
  const id=n=>names[n%8]+' #'+n;
  const pair=r=>id(r.buyer)+'   /   '+id(r.seller);
  const print=(r,t,y,color)=>'<text x="46" y="'+y+'" fill="'+color+'" font-size="18" font-weight="bold">'+t+'</text>'+
    '<text x="287" y="'+y+'" font-size="22">'+pair(r)+'</text>'+
    '<text x="697" y="'+y+'" font-size="22">Ref '+r.mid+'</text>'+
    '<text x="891" y="'+y+'" font-size="22">Trade '+r.price+'</text>';
  const marks=base.map(r=>'<rect x="'+(x(r.t)-4)+'" width="8" y="254" height="18" rx="2" fill="'+
    (prices.includes(r.t)?'#fb905c':diffs.includes(r.t)?'#77ded1':'#385265')+'"/>').join('');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 360" width="1120" height="360" role="img">',
    '<title>One edit in auction 34 changes twelve later trades</title>',
    '<rect width="1120" height="360" rx="18" fill="#112d3c"/>',
    '<g fill="#fffefa" font-family="Segoe UI,Arial,sans-serif">',
    '<text x="46" y="51" font-size="25" font-weight="bold">Auction 34</text>',
    '<text x="1071" y="51" text-anchor="end" fill="#b8d0d9" font-size="18">64 bots   /   192 connected RTL instances   /   384 clocks</text>',
    '<path d="M46 73H1074 M46 190H1074" stroke="#486271"/>',
    print(base[33],'ORIGINAL',116,'#77ded1'),print(shock[33],'ONE TICK LOWER',160,'#fb905c'),
    '<text x="46" y="228" font-size="17">Auction 1</text>',
    '<text x="1068" y="228" text-anchor="end" font-size="17">64</text>',
    '<text x="584" y="228" font-size="17" text-anchor="middle">Edit at 34</text>',
    '<path d="M584 234v14" stroke="#fffefa" stroke-width="2"/>',marks,
    '<g font-size="17"><rect x="46" y="308" width="13" height="13" fill="#77ded1"/><text x="70" y="321">New pair, same price</text>',
    '<rect x="285" y="308" width="13" height="13" fill="#fb905c"/><text x="309" y="321">New pair and price</text>',
    '<text x="1070" y="321" text-anchor="end" fill="#b8d0d9">12 later pairs change · 6 prices change</text></g>',
    '</g></svg>',''
  ].join('\n');
};
