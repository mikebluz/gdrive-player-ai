// ── BLOOM V3 — the simplified surface (2026-11-25) ─────────────────────────
// Same engine, same saved data, same v2 cards underneath. V3 lays a short face
// over each v2 layer card and adds one area card, so V2 and V3 can be flipped
// on the same song and compared (bloom-versions.html indexes them).
//
//   card face:  Role · Busy / Loose / Wander · Changes · Sound · FX characters
//               · Role rules — then "Every setting", the whole v2 card, untouched.
//   area card:  Change over time — Novelty's amount + axes, saved and applied
//               live; each row it drives says what it set, or "Tuned" once you
//               changed it yourself (Novelty then leaves it alone).
//
// WRITES go through `V2.v3Set` (18-layer-v2.js), the same commit path a v2
// control takes. New fields are ADDITIVE and absent by default: `L.v3`
// (macro positions, role, FX amounts), `L.guard` (role rules, engine stage
// `guardStage`), `cfg.v3nov` (Novelty settings + what it last wrote).
// Choosing V3 changes nothing a song plays until a V3 control is moved.
(function () {
  'use strict';
  const LS = 'bloomUI';
  // ?bloom=v3 / ?bloom=v2 picks the version for this load AND remembers it.
  try {
    const m = /[?&]bloom=(v2|v3)\b/.exec(location.search || '');
    if (m) localStorage.setItem(LS, m[1]);
  } catch (e) {}
  let ver = 'v2';
  try { ver = localStorage.getItem(LS) === 'v3' ? 'v3' : 'v2'; } catch (e) {}
  let lastE = null;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const V2 = () => window._v2;
  const cfgOf = () => { try { return lastE ? lastE.getCfg() : null; } catch (e) { return null; } };
  const layerById = (id) => { const c = cfgOf(); return c && Array.isArray(c.layers) ? c.layers.find((x) => x && (x.id | 0) === (id | 0) && x.part) : null; };
  const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);

  // ── ROLES — what a layer is for, and the rules that come with it ─────────
  // Registers are MIDI: E1 = 28, E3 = 52, C3 = 48, C6 = 84.
  const ROLES = [
    { id: 'bass',   lab: 'Bass',     guard: { lo: 28, hi: 52, land: 1, step: 5 } },
    { id: 'line',   lab: 'Line',     guard: { lo: 55, hi: 79, land: 1, step: 7, kick: 1 } },
    { id: 'arp',    lab: 'Arp',      guard: { lo: 52, hi: 84, kick: 1 } },
    { id: 'pulse',  lab: 'Pulse',    guard: { lo: 48, hi: 72 } },
    { id: 'chords', lab: 'Chords',   guard: { lo: 48, hi: 76, land: 1 } },
    { id: 'beat',   lab: 'Beat',     guard: {} },
    { id: 'amb',    lab: 'Ambience', guard: { lo: 48, hi: 84, share: 1 } },
  ];
  const roleOf = (L) => {
    const r = L && L.v3 && L.v3.role;
    if (r && ROLES.some((x) => x.id === r)) return r;
    if (L && L.instrument && L.instrument.voice === 'kit') return 'beat';
    return '';
  };
  const NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const nm = (m) => NOTE[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

  // ── THE THREE TAKE SLIDERS — each a ratio map over existing fields ───────
  // 50 is neutral on Busy (below thins, above adds ghosts/flourishes);
  // Loose and Wander start at 0.
  const MAC = {
    busy: { lab: 'Busy', def: 50, what: 'rests · ghosts · phrasing · flourishes',
      map: (b) => b < 50
        ? { restProb: Math.round((50 - b) * 1.2), ghosts: 0, phrasing: 0, twist: 0, 'flourish.amount': 0 }
        : { restProb: 0, ghosts: Math.round((b - 50) * 0.9), phrasing: Math.round((b - 50) * 0.8),
            twist: Math.round((b - 50) * 0.5), 'flourish.amount': Math.round((b - 50) * 0.8) } },
    loose: { lab: 'Loose', def: 0, what: 'length · start · rate drift · humanize',
      map: (l) => ({ lenVary: Math.round(l * 0.6), 'part.rhythm.rateVar': Math.round(l * 0.35),
        startVary: Math.round(l * 0.3), humanize: Math.round(l * 0.4), velVar: Math.round(l * 0.4) }) },
    wander: { lab: 'Wander', def: 0, what: 'step size · range · ornament · slide',
      map: (w) => ({ proximity: Math.round(100 - w), 'part.pitch.span': 1 + Math.round(w / 100 * 7),
        ornament: Math.round(w * 0.3), slide: w > 60 ? Math.round((w - 60) * 0.75) : 0,
        'part.pitch.randomness': Math.round(w * 0.4) }) },
  };
  const macVal = (L, k) => { const v = L && L.v3 && L.v3[k]; return Number.isFinite(v) ? v : MAC[k].def; };
  // CUSTOM once a target field no longer matches the slider (edited under Every setting)
  const macCustom = (L, k) => {
    if (!(L && L.v3 && Number.isFinite(L.v3[k]))) return false;
    const want = MAC[k].map(L.v3[k]);
    return Object.keys(want).some((f) => { const cur = +get(L, f) || 0; return Math.abs(cur - want[f]) > 1; });
  };

  // ── CHANGES — how often the notes move on (`L.chg`) ─────────────────────
  const CHG = [
    { id: 'hold', lab: 'Holds',    hint: 'same notes every pass',   set: { 'chg.ev': 0 } },
    { id: 'ev',   lab: 'Evolves',  hint: 'new notes every 4 passes', set: { 'chg.ev': undefined, 'chg.am': undefined } },
    { id: 'rest', lab: 'Restless', hint: 'new notes every pass',    set: { 'chg.ev': 1, 'chg.am': 100 } },
  ];
  const chgOf = (L) => {
    const ev = L && L.chg && L.chg.ev;
    if (ev === 0) return 'hold';
    if (ev === 1) return 'rest';
    return 'ev';
  };

  // ── SOUND — Bright = filter, Length = the envelope's tail ───────────────
  const lenToMs = (x) => ({ 'instrument.release': Math.round(80 * Math.pow(75, x / 100)), 'instrument.decay': Math.round(60 * Math.pow(40, x / 100)) });
  const msToLen = (ms) => clamp(Math.round(100 * Math.log((+ms || 1200) / 80) / Math.log(75)), 0, 100);

  // ── FX CHARACTERS — presets over the existing stages, one Amount each ───
  const FX = [
    { id: 'dub',    lab: 'Dub delay',   what: 'delay with dark repeats',
      on: (a) => ({ 'delay.mix': Math.round(a * 0.6), 'delay.feedback': 55, 'delay.fxDamp': 60, 'delay.ping': 1 }), off: { 'delay.mix': 0 } },
    { id: 'wobble', lab: 'Tape wobble', what: 'slow chorus',
      on: (a) => ({ 'chorus.mix': Math.round(a * 0.7), 'chorus.depth': 60, 'chorus.rate': 15 }), off: { 'chorus.mix': 0 } },
    { id: 'stut',   lab: 'Stutter',     what: 'grain glitch',
      on: (a) => ({ 'glitch.mix': Math.round(a * 0.5), 'glitch.rate': 40, 'glitch.jitter': 50 }), off: { 'glitch.mix': 0 } },
    { id: 'shim',   lab: 'Shimmer',     what: 'echoes climbing the scale',
      on: (a) => ({ 'pecho.on': true, 'pecho.step': 2, 'pecho.repeats': 4, 'pecho.feedback': Math.round(30 + a * 0.5) }), off: { 'pecho.on': false } },
    { id: 'grit',   lab: 'Grit',        what: 'drive',
      on: (a) => ({ 'dist.mix': Math.round(a * 0.7), 'dist.amount': 55, 'dist.tone': 60 }), off: { 'dist.mix': 0 } },
    { id: 'drift',  lab: 'Drift wide',  what: 'phaser + auto-pan',
      on: (a) => ({ 'phaser.mix': Math.round(a * 0.5), 'autopan.mix': Math.round(a * 0.6), 'autopan.depth': 80, 'autopan.rate': 20 }),
      off: { 'phaser.mix': 0, 'autopan.mix': 0 } },
  ];
  const fxAmt = (L, id) => { const f = L && L.v3 && L.v3.fx; return f && Number.isFinite(f[id]) ? f[id] : null; };

  function write(id, fields) {
    const v = V2();
    if (!v || typeof v.v3Set !== 'function') return false;
    return v.v3Set(id, fields);
  }
  function rebuildCard(id) {
    const v = V2(); if (!v || !lastE) return;
    try { const h = document.getElementById('bloom-v2-layers'); if (h) h._sig = ''; v.render(lastE, { only: id | 0 }); } catch (e) {}
  }

  // ── THE FACE ─────────────────────────────────────────────────────────────
  function slider(k, L) {
    const v = macVal(L, k), c = macCustom(L, k);
    return '<div class="v3-mac">' +
      '<label class="v3-maclab" for="v3m-' + L.id + '-' + k + '">' + MAC[k].lab +
        (c ? ' <span class="v3-custom">custom</span>' : '') + '</label>' +
      '<input type="range" min="0" max="100" step="1" class="ambient-sl v3-range" id="v3m-' + L.id + '-' + k + '" data-v3mac="' + k + '" value="' + v + '">' +
      '<span class="v3-macval">' + v + '</span>' +
      '<div class="ambient-hint v3-what">' + MAC[k].what + '</div></div>';
  }
  function faceHtml(L) {
    const id = L.id | 0, role = roleOf(L), kit = L.instrument && L.instrument.voice === 'kit';
    const g = L.guard || {};
    const roleChips = ROLES.map((r) => '<button type="button" class="ambient-seg v3-role' + (role === r.id ? ' on v3-sel' : '') +
      '" data-v3role="' + r.id + '" aria-pressed="' + (role === r.id) + '">' + r.lab + '</button>').join('');
    const chg = chgOf(L);
    const chgSeg = CHG.map((c) => '<button type="button" class="ambient-seg v3-chg' + (chg === c.id ? ' on v3-sel' : '') +
      '" data-v3chg="' + c.id + '" aria-pressed="' + (chg === c.id) + '">' + c.lab + '</button>').join('');
    const chgHint = (CHG.find((c) => c.id === chg) || CHG[1]).hint;
    const bright = Number.isFinite(L.cutoff) ? L.cutoff : 100;
    const len = msToLen(L.instrument && L.instrument.release);
    const tone = (L.instrument && L.instrument.tone) || 'grid voice';
    const fxOn = FX.filter((f) => fxAmt(L, f.id) != null);
    const fxSel = (L.v3 && L.v3.fxSel && FX.some((f) => f.id === L.v3.fxSel)) ? L.v3.fxSel : (fxOn[0] && fxOn[0].id) || '';
    const fxGrid = FX.map((f) => {
      const on = fxAmt(L, f.id) != null;
      return '<button type="button" class="v3-fx' + (on ? ' on' : '') + (fxSel === f.id ? ' v3-sel' : '') + '" data-v3fx="' + f.id + '" aria-pressed="' + on + '">' +
        '<span class="v3-fxname">' + f.lab + '</span><span class="ambient-hint">' + (on ? 'on · ' + fxAmt(L, f.id) : f.what) + '</span></button>';
    }).join('');
    const sel = FX.find((f) => f.id === fxSel);
    const fxAmtRow = sel && fxAmt(L, sel.id) != null
      ? '<div class="v3-mac"><label class="v3-maclab" for="v3fx-' + id + '">' + sel.lab + '</label>' +
        '<input type="range" min="0" max="100" step="1" class="ambient-sl v3-range" id="v3fx-' + id + '" data-v3fxamt="' + sel.id + '" value="' + fxAmt(L, sel.id) + '">' +
        '<span class="v3-macval">' + fxAmt(L, sel.id) + '</span></div>'
      : '<div class="ambient-hint">Tap a character to turn it on. Tap again to pick it, a third time to turn it off.</div>';
    const ruleRow = (k, lab, hint, on) => '<div class="v3-rule"><div class="v3-rulet"><span class="v3-rulename">' + lab + '</span>' +
      '<span class="ambient-hint">' + hint + '</span></div>' +
      '<button type="button" class="ambient-toggle v3-rulesw' + (on ? ' on' : '') + '" data-v3rule="' + k + '" aria-pressed="' + !!on + '">' + (on ? 'On' : 'Off') + '</button></div>';
    const regOn = Number.isFinite(g.lo);
    const rules = !role ? '<div class="ambient-hint">Pick a role and its rules switch on. They shape every take; turning one off changes nothing else.</div>' :
      (kit ? '' : ruleRow('reg', 'Stay in register', regOn ? nm(g.lo) + ' to ' + nm(g.hi) +
          ' <button type="button" class="ambient-step-btn v3-regdn" data-v3reg="-12" aria-label="Register down an octave">−</button>' +
          '<button type="button" class="ambient-step-btn v3-regup" data-v3reg="12" aria-label="Register up an octave">+</button>' : 'notes fold into the role’s range', regOn) +
        ruleRow('land', 'Land on chord tones', 'each change’s first hit is a chord tone', g.land) +
        ruleRow('step', 'Small steps', g.step ? 'leaps up to ' + g.step + ' semitones fold back' : 'big leaps fold an octave closer', g.step)) +
      ruleRow('kick', 'Leave room for the kick', 'drops hits on a Beat layer’s kick, except on a change', g.kick) +
      ruleRow('share', 'Share the bar', 'thins out when earlier sharing layers are busy', g.share);
    return '<div class="v3-face" data-v3id="' + id + '">' +
      '<div class="v3-sec"><div class="v3-h">Role</div><div class="v3-roles">' + roleChips + '</div></div>' +
      '<div class="v3-sec"><div class="v3-hrow"><div class="v3-h">This take</div><span class="ambient-hint v3-teal">New take rolls them again</span></div>' +
        slider('busy', L) + slider('loose', L) + slider('wander', L) +
        '<button type="button" class="btn v3-newtake" data-v3newtake="1">New take</button></div>' +
      '<div class="v3-sec"><div class="v3-hrow"><div class="v3-h">Changes</div><span class="ambient-hint">' + chgHint + '</span></div>' +
        '<div class="v3-seg">' + chgSeg + '</div></div>' +
      (kit ? '' : '<div class="v3-sec"><div class="v3-hrow"><div class="v3-h">Sound</div><span class="ambient-hint">' + esc(tone) + '</span></div>' +
        '<div class="v3-mac"><label class="v3-maclab" for="v3b-' + id + '">Bright</label><input type="range" min="0" max="100" step="1" class="ambient-sl v3-range" id="v3b-' + id + '" data-v3snd="bright" value="' + bright + '"><span class="v3-macval">' + bright + '</span></div>' +
        '<div class="v3-mac"><label class="v3-maclab" for="v3l-' + id + '">Length</label><input type="range" min="0" max="100" step="1" class="ambient-sl v3-range" id="v3l-' + id + '" data-v3snd="len" value="' + len + '"><span class="v3-macval">' + len + '</span></div></div>') +
      '<div class="v3-sec"><div class="v3-hrow"><div class="v3-h">FX</div><span class="ambient-hint">' + (fxOn.length ? fxOn.length + ' on' : 'none') + '</span></div>' +
        '<div class="v3-fxgrid">' + fxGrid + '</div>' + fxAmtRow + '</div>' +
      '<div class="v3-sec"><div class="v3-hrow"><div class="v3-h">Rules' + (role ? ' for ' + ROLES.find((r) => r.id === role).lab : '') + '</div></div>' + rules + '</div>' +
      '<div class="v3-every">Every setting</div>' +
    '</div>';
  }
  function decorate(L, html) {
    if (!L || !L.part) return html;
    let out = html.replace('class="ambient-layer v2-layer', 'class="ambient-layer v2-layer v3-card');
    const at = out.indexOf('<div class="ambient-layer-body">');
    if (at < 0) return out;
    const k = at + '<div class="ambient-layer-body">'.length;
    return out.slice(0, k) + faceHtml(L) + out.slice(k);
  }

  // ── HANDLERS (delegated on document; scoped to .v3-face) ────────────────
  const idOf = (el) => { const f = el.closest('.v3-face'); return f ? (f.getAttribute('data-v3id') | 0) : 0; };
  function setV3(L, patch) {
    const cur = (L.v3 && typeof L.v3 === 'object') ? JSON.parse(JSON.stringify(L.v3)) : {};
    Object.keys(patch).forEach((k) => { if (patch[k] === undefined) delete cur[k]; else cur[k] = patch[k]; });
    return Object.keys(cur).length ? cur : undefined;
  }
  document.addEventListener('input', (e) => {
    const t = e.target; if (!t || !t.closest || !t.closest('.v3-face')) return;
    e.stopPropagation();   // v2's delegated input handler never sees a V3 control
    const val = t.parentNode && t.parentNode.querySelector('.v3-macval');
    if (val) val.textContent = t.value;
    const id = idOf(t), L = layerById(id); if (!L) return;
    const v = t.value | 0;
    if (t.dataset.v3mac) {
      const k = t.dataset.v3mac;
      write(id, Object.assign({}, MAC[k].map(v), { v3: setV3(L, { [k]: v }) }));
    } else if (t.dataset.v3snd === 'bright') write(id, { cutoff: v });
    else if (t.dataset.v3snd === 'len') write(id, lenToMs(v));
    else if (t.dataset.v3fxamt) {
      const f = FX.find((x) => x.id === t.dataset.v3fxamt); if (!f) return;
      const fx = Object.assign({}, (L.v3 && L.v3.fx) || {}, { [f.id]: v });
      write(id, Object.assign({}, f.on(v), { v3: setV3(L, { fx }) }));
    }
  }, true);
  // a release re-renders the card so every v2 row under Every setting shows the new value
  document.addEventListener('change', (e) => {
    const t = e.target; if (!t || !t.closest || !t.closest('.v3-face')) return;
    e.stopPropagation();
    if (t.type === 'range') rebuildCard(idOf(t));
  }, true);
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest && e.target.closest('.v3-face button');
    if (!t) return;
    e.stopPropagation();
    const id = idOf(t), L = layerById(id); if (!L) return;
    if (t.dataset.v3role) {
      const r = ROLES.find((x) => x.id === t.dataset.v3role); if (!r) return;
      const same = roleOf(L) === r.id && L.v3 && L.v3.role === r.id;
      // tapping the lit role clears it — and its rules — back to plain v2
      write(id, same ? { v3: setV3(L, { role: undefined }), guard: undefined }
                     : { v3: setV3(L, { role: r.id }), guard: Object.keys(r.guard).length ? Object.assign({}, r.guard) : undefined });
    } else if (t.dataset.v3chg) {
      const c = CHG.find((x) => x.id === t.dataset.v3chg); if (c) write(id, c.set);
    } else if (t.dataset.v3fx) {
      const f = FX.find((x) => x.id === t.dataset.v3fx); if (!f) return;
      const cur = fxAmt(L, f.id), sel = L.v3 && L.v3.fxSel;
      const fx = Object.assign({}, (L.v3 && L.v3.fx) || {});
      if (cur == null) { fx[f.id] = 50; write(id, Object.assign({}, f.on(50), { v3: setV3(L, { fx, fxSel: f.id }) })); }
      else if (sel !== f.id) write(id, { v3: setV3(L, { fxSel: f.id }) });
      else { delete fx[f.id]; write(id, Object.assign({}, f.off, { v3: setV3(L, { fx: Object.keys(fx).length ? fx : undefined, fxSel: undefined }) })); }
    } else if (t.dataset.v3rule) {
      const k = t.dataset.v3rule, role = ROLES.find((x) => x.id === roleOf(L));
      const g = Object.assign({}, L.guard || {}), base = (role && role.guard) || {};
      if (k === 'reg') {
        if (Number.isFinite(g.lo)) { delete g.lo; delete g.hi; }
        else { g.lo = Number.isFinite(base.lo) ? base.lo : 48; g.hi = Number.isFinite(base.hi) ? base.hi : 72; }
      } else if (k === 'step') { if (g.step) delete g.step; else g.step = base.step || 5; }
      else { if (g[k]) delete g[k]; else g[k] = 1; }
      write(id, { guard: Object.keys(g).length ? g : undefined });
    } else if (t.dataset.v3reg) {
      const d = t.dataset.v3reg | 0, g = Object.assign({}, L.guard || {});
      if (!Number.isFinite(g.lo)) return;
      if (g.lo + d < 12 || g.hi + d > 120) return;
      g.lo += d; g.hi += d; write(id, { guard: g });
    } else if (t.dataset.v3newtake) {
      try { const v = V2(); if (v && v.newTake) v.newTake(L); } catch (x) {}
      write(id, {});
    } else return;
    rebuildCard(id);
  }, true);

  // ── AREA: CHANGE OVER TIME ──────────────────────────────────────────────
  // Novelty's plan (`_ambNovPlan`) drives Salt, Rubato, Order, Arc, Mix move,
  // Breath, Flourish, Repeats and Chance. V3 keeps its settings in
  // `cfg.v3nov = { amount, bal, applied: { row label: value it wrote } }` and
  // applies on every release. A row whose current value is no longer what V3
  // wrote was TUNED by hand; V3 then skips it until you tap it back.
  const AXES = [['h', 'Harmony'], ['t', 'Time'], ['f', 'Form'], ['x', 'Texture'], ['i', 'Instrument']];
  const novOf = (cfg) => {
    const n = (cfg && cfg.v3nov && typeof cfg.v3nov === 'object') ? cfg.v3nov : {};
    const bal = {}; AXES.forEach(([k]) => { bal[k] = clamp(Number.isFinite(n.bal && n.bal[k]) ? n.bal[k] : 50, 0, 100); });
    return { amount: clamp(Number.isFinite(n.amount) ? n.amount : 0, 0, 100), bal, applied: (n.applied && typeof n.applied === 'object') ? n.applied : {} };
  };
  const planOf = (cfg, st) => { try { return (typeof _ambNovPlan === 'function') ? _ambNovPlan(cfg, { amount: st.amount, bal: st.bal }) : []; } catch (e) { return []; } };
  const tunedRow = (row, st) => (row.label in st.applied) && String(row.from) !== String(st.applied[row.label]);
  function areaRefresh(E) {
    const call = (f, ...a) => { try { if (typeof window[f] === 'function') window[f](...a); } catch (e) {} };
    call('_ambSyncControls', E); call('_ambRenderProgOverview', E); call('_ambSaltReadoutSync', E, true);
    try { if (E._novPaint) E._novPaint(); } catch (e) {}
    try { if (E.timer && typeof _ambSyncMods === 'function') _ambSyncMods(); } catch (e) {}
    try { if (typeof persistWorkspace === 'function') persistWorkspace(); } catch (e) {}
  }
  function novApply(E, untune) {
    const run = () => {
      const cfg = E.getCfg(); if (!cfg) return;
      const st = novOf(cfg), plan = planOf(cfg, st), p = cfg.prog;
      const applied = Object.assign({}, st.applied);
      plan.forEach((row) => {
        if (!row.write || row.live === false || !p) return;
        if (tunedRow(row, st) && row.label !== untune) return;
        try { row.write(p); applied[row.label] = String(row.to); } catch (e) {}
      });
      cfg.v3nov = { amount: st.amount, bal: st.bal, applied };
    };
    try { (typeof _ambWithCfgHold === 'function') ? _ambWithCfgHold(E, run) : run(); } catch (e) { try { run(); } catch (x) {} }
    areaRefresh(E);
    paintArea(E);
  }
  function areaHtml(E) {
    const cfg = E.getCfg(); const st = novOf(cfg); const plan = planOf(cfg, st);
    const rows = plan.filter((r) => r.live !== false).map((r) => {
      const tuned = tunedRow(r, st), set = r.label in st.applied;
      return '<div class="v3-drive"><div class="v3-rulet"><span class="v3-rulename">' + esc(r.label) + '</span>' +
        '<span class="ambient-hint">' + esc(tuned ? r.from : (set ? st.applied[r.label] : r.to)) + '</span></div>' +
        (tuned ? '<button type="button" class="ambient-seg v3-untune" data-v3untune="' + esc(r.label) + '" title="Let Novelty set it again">Tuned ✕</button>'
               : '<span class="ambient-hint">' + (set ? 'from Novelty' : (st.amount ? 'on release' : 'off')) + '</span>') + '</div>';
    }).join('') || '<div class="ambient-hint">Add a part with chords to give Novelty more to drive. Arc and Mix move still work without one.</div>';
    const axes = AXES.map(([k, lab]) => '<div class="v3-mac"><label class="v3-maclab" for="v3ax-' + k + '">' + lab + '</label>' +
      '<input type="range" min="0" max="100" step="1" class="ambient-sl v3-range" id="v3ax-' + k + '" data-v3ax="' + k + '" value="' + st.bal[k] + '"><span class="v3-macval">' + st.bal[k] + '</span></div>').join('');
    return '<div class="v3-hrow"><div class="v3-h">Change over time</div><span class="ambient-hint">V3</span></div>' +
      '<div class="v3-mac"><label class="v3-maclab" for="v3nov-amt">Novelty</label><input type="range" min="0" max="100" step="1" class="ambient-sl v3-range" id="v3nov-amt" data-v3ax="amount" value="' + st.amount + '"><span class="v3-macval">' + st.amount + '</span></div>' +
      '<div class="ambient-hint">Where the change goes. 50 is even.</div>' + axes +
      '<div class="v3-h v3-sub">Novelty drives</div>' + rows +
      '<div class="ambient-hint">Each card below still opens and edits on its own. A row you change there shows Tuned, and Novelty leaves it alone until you tap ✕.</div>';
  }
  // the MASTER Bloom's bar — the lane pad builds its own copy with another prefix
  const varBar = () => (lastE && document.getElementById((lastE.idPrefix || 'mix-bloom-') + 'prog-varbar')) ||
    document.getElementById('mix-bloom-prog-varbar');
  function paintArea(E) {
    if (!E) return;
    const bar = varBar();
    let box = document.getElementById('bloom-v3-area');
    if (ver !== 'v3' || !bar || !bar.parentNode) { if (box) box.remove(); return; }
    if (!box || box.nextSibling !== bar) {
      if (box) box.remove();
      box = document.createElement('div'); box.id = 'bloom-v3-area'; box.className = 'v3-area';
      bar.parentNode.insertBefore(box, bar);
    }
    if (box.contains(document.activeElement) && document.activeElement.type === 'range') return;   // never under the finger
    box.innerHTML = areaHtml(E);
  }
  document.addEventListener('input', (e) => {
    const t = e.target; if (!t || !t.closest || !t.closest('#bloom-v3-area') || !t.dataset.v3ax || !lastE) return;
    const val = t.parentNode && t.parentNode.querySelector('.v3-macval'); if (val) val.textContent = t.value;
  }, true);
  document.addEventListener('change', (e) => {
    const t = e.target; if (!t || !t.closest || !t.closest('#bloom-v3-area') || !t.dataset.v3ax || !lastE) return;
    const cfg = lastE.getCfg(), st = novOf(cfg), k = t.dataset.v3ax, v = clamp(t.value | 0, 0, 100);
    if (k === 'amount') st.amount = v; else st.bal[k] = v;
    cfg.v3nov = { amount: st.amount, bal: st.bal, applied: st.applied };
    t.blur(); novApply(lastE);
  }, true);
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest && e.target.closest('#bloom-v3-area [data-v3untune]');
    if (!t || !lastE) return;
    e.stopPropagation(); novApply(lastE, t.getAttribute('data-v3untune'));
  }, true);

  // ── THE VERSION SWITCH — beside the layer list, in both versions ────────
  function paintSwitch() {
    const h = document.getElementById('bloom-v2-layers'); if (!h || !h.parentNode) return;
    let sw = document.getElementById('bloom-ver-switch');
    if (!sw) {
      sw = document.createElement('div'); sw.id = 'bloom-ver-switch'; sw.className = 'v3-switch';
      h.parentNode.insertBefore(sw, h);
    } else if (sw.nextSibling !== h) h.parentNode.insertBefore(sw, h);
    const b = (v, lab) => '<button type="button" class="ambient-seg' + (ver === v ? ' on v3-sel' : '') + '" data-bloomver="' + v + '" aria-pressed="' + (ver === v) + '">' + lab + '</button>';
    sw.innerHTML = '<span class="ambient-hint">Bloom</span><div class="v3-seg">' + b('v2', 'V2') + b('v3', 'V3 simplified') + '</div>' +
      '<a class="ambient-hint v3-verlink" href="bloom-versions.html">Compare</a>';
  }
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest && e.target.closest('[data-bloomver]');
    if (!t) return;
    setVer(t.getAttribute('data-bloomver'));
  }, true);
  function setVer(v) {
    ver = v === 'v3' ? 'v3' : 'v2';
    try { localStorage.setItem(LS, ver); } catch (e) {}
    try { document.body.classList.toggle('bloom-v3', ver === 'v3'); } catch (e) {}
    const h = document.getElementById('bloom-v2-layers');
    if (h) h._sig = '';
    try { if (lastE && V2()) V2().render(lastE); } catch (e) {}
    paintSwitch(); paintArea(lastE);
  }

  // ── HOOK: every v2 render repaints the switch and the area card ─────────
  function hook() {
    const v = V2();
    if (!v || typeof v.render !== 'function') return false;
    if (v.render._v3) return true;
    const r = v.render;
    const w = function (E) {
      if (E) lastE = E;
      const out = r.apply(this, arguments);
      try { paintSwitch(); paintArea(lastE); } catch (e) {}
      return out;
    };
    w._v3 = true;
    v.render = w;
    return true;
  }
  if (!hook()) { let n = 0; const t = setInterval(() => { if (hook() || ++n > 200) clearInterval(t); }, 50); }
  // the Variation tab is built by 17-ambient on its own clock — repaint when it appears
  try {
    // one check per frame at most, and only in V3 — the playhead mutates the DOM constantly
    let queued = false;
    new MutationObserver(() => {
      if (ver !== 'v3' || !lastE || queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        const bar = varBar();
        const box = document.getElementById('bloom-v3-area');
        if (bar && (!box || box.nextSibling !== bar)) paintArea(lastE);
      });
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  try { document.addEventListener('DOMContentLoaded', () => document.body.classList.toggle('bloom-v3', ver === 'v3')); if (document.body) document.body.classList.toggle('bloom-v3', ver === 'v3'); } catch (e) {}

  window._bloomV3 = { on: () => ver === 'v3', version: () => ver, set: setVer, decorate, roles: ROLES, fx: FX, macros: MAC };
})();
