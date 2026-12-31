// PROBE — Lessen phone audit: walks every UI state (empty, generated + Advanced + each FX group,
// save dialog, Pieces + composites + composer, inspector) at one width and flags clipped text
// (dropdowns by their LONGEST option), button text overflow, squeezed names, anything past the
// screen edge, page h-scroll, and tap targets under 36px. Usage: node test/probe-lessen-phone.mjs 320
// (needs npm start on :3001). Expect '0 issues' at 320 and 390.
import puppeteer from 'puppeteer-core';
const W = +(process.argv[2]||390);
const b = await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:'new'});
const p = await b.newPage(); await p.setViewport({width:W,height:800,isMobile:true,hasTouch:true});
await p.goto('http://localhost:3001/lessen.html',{waitUntil:'load',timeout:8000});
const audit = (label) => p.evaluate((label, W)=>{
  const out=[]; const vis = (el)=>{ const r=el.getBoundingClientRect(); return r.width>0 && r.height>0 && el.closest('.ls-own, dialog[open]') && !el.closest('#ls-shadow'); };
  const name=(el)=> (el.id?'#'+el.id:el.tagName.toLowerCase()+(el.className&&typeof el.className==='string'?'.'+el.className.trim().split(/\s+/)[0]:''))+' "'+(el.textContent||el.value||'').trim().slice(0,28)+'"';
  const cv=document.createElement('canvas').getContext('2d');
  document.querySelectorAll('body *').forEach(el=>{
    if (!vis(el)) return; const r=el.getBoundingClientRect(); const cs=getComputedStyle(el);
    if (r.right > W + 0.5 || r.left < -0.5) out.push('EDGE '+name(el)+' '+Math.round(r.left)+'..'+Math.round(r.right));
    /* swap-sel is an invisible picker laid over a name that wraps — exempt */ if (el.tagName==='SELECT' && !el.classList.contains('swap-sel')) { cv.font=cs.fontSize+' '+cs.fontFamily; let worst=null, tw=0; [...el.options].forEach(o=>{ const w=cv.measureText(o.text).width; if (w>tw){tw=w; worst=o.text;} }); const room=el.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight); if (tw>room+1) out.push('SELECT-CLIP '+(el.id||el.className)+' longest "'+worst+'" '+Math.round(tw)+' > room '+Math.round(room)); }
    else if ([...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim()) && el.scrollWidth > el.clientWidth+1 && cs.overflow!=='visible') out.push('TEXT-CLIP '+name(el));
    if (el.matches('button') && el.scrollWidth > el.clientWidth + 1) out.push('BTN-TEXT '+name(el)+' '+el.scrollWidth+'>'+el.clientWidth);
    if (el.matches('.item-name, .item-meta, .seq-n, .tn-n, .now-name') && r.width < 140 && (el.textContent||'').length > 12) out.push('NARROW '+name(el)+' w='+Math.round(r.width));
    const tap = el.matches('button, select, input:not([type=hidden]), summary, a');
    if (tap && !el.disabled && r.height < 36 && !el.closest('.tl') && !el.closest('.beatgrid')) out.push('TAP '+name(el)+' h='+Math.round(r.height));
  });
  if (document.documentElement.scrollWidth > W) out.push('PAGE-HSCROLL '+document.documentElement.scrollWidth);
  return [...new Set(out)].map(x=>label+': '+x);
}, label, W);
let all=[];
all.push(...await audit('empty'));
await p.evaluate(()=>{ document.getElementById('ls-tab-layers').click(); document.getElementById('ls-comp').open=true; });
await p.click('#ls-gen'); all.push(...await audit('generated+adv'));
for (const k of ['delay','dist','glitch','pecho','chop','eq']) { await p.select('#ls-ed-fx',k); all.push(...await audit('fx:'+k)); }
await p.evaluate(()=>{ document.getElementById('ls-save').click(); }); await new Promise(r=>setTimeout(r,100)); all.push(...await audit('save-dlg'));
await p.evaluate(()=>{ document.getElementById('ls-dlg-name').value='A Very Long Piece Name For Testing Wraps'; document.getElementById('ls-dlg-ok').click(); });
await p.click('#ls-gen'); await p.evaluate(()=>{ document.getElementById('ls-save').click(); document.getElementById('ls-dlg-ok').click(); });
await p.evaluate(()=>{ document.querySelectorAll('#ls-bank .item')[1].querySelector('[data-a="add"]').click(); document.querySelectorAll('#ls-bank .item')[0].querySelector('[data-a="add"]').click(); document.getElementById('ls-comp-make').click(); document.getElementById('ls-save').click(); document.getElementById('ls-dlg-ok').click(); });
await p.evaluate(()=>{ document.querySelectorAll('#ls-bank .item')[0].querySelector('[data-a="add"]').click(); });
all.push(...await audit('pieces+composer'));
await p.evaluate(()=>{ document.querySelectorAll('#ls-bank .item')[0].querySelector('[data-a="tree"]').click(); }); await new Promise(r=>setTimeout(r,100));
all.push(...await audit('inspector'));
console.log('width', W, '—', all.length, 'issues'); console.log(all.join('\n'));
await b.close();
