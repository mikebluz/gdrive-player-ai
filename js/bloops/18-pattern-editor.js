// ▦ THE PATTERN EDITOR (2026-10-06) — a Pattern layer's step grid, full screen.
//
// The ⤢ Editor on a Pattern card opens it. It edits what the engine plays, in the
// store's own shapes (no new fields):
//   · a PITCHED pattern — `part.pitch.kind:'grid'`, `part.pitch.rows = { "<midi>": { c:
//     [[start, len], …] } }`: one run per hit, a hold is a longer run (the normalizer
//     derives `rhythm.cells` from the rows). A pattern whose notes come from a pitch RULE
//     is written onto rows the first time it is edited, from what it plays — so the first
//     touch changes nothing you can hear.
//   · a DRUM pattern — `part.rhythm.lanes[lane][step]` 0/1, a lane per drum.
// Gestures (✎ Draw): tap an empty step = a hit (and you hear it); drag right = hold it
// (drums: paint the lane); tap a hit = remove it; press a hit and drag = resize it.
// ⌨ Compose: keys (or drum pads) write at the teal cursor and step it on; keys pressed
// together land on one step; the grid becomes the cursor's ruler.
// Everything goes through window._v2 (the two-IIFE rule), like Generate V2.
(function () {
  'use strict';
  const V2 = window._v2;
  if (!V2) return;
  const esc = (x) => String(x == null ? '' : x).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const NM = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const nameOf = (m) => NM[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const isBlack = (m) => [1, 3, 6, 8, 10].indexOf(((m % 12) + 12) % 12) >= 0;
  const LANE_COL = ['#e5484d', '#f0a35e', '#e9559f', '#16b6e8', '#14d39b', '#9d5fd9', '#e3c46d', '#4a7aa0'];
  const NOTE = '#5b93e0';
  // A STEP WEARS ITS PART (restored 2026-10-15 — the card's step grid did this and
  // the move here dropped it): on a per-part layer the note chips take the part's
  // hue through `--pt`, the one palette (`[data-part]` in bloops.css); a layer with
  // no part identity keeps the editor's own blue.
  const NOTE_C = 'var(--pt, ' + NOTE + ')';
  const partAttrOf = (L) => ((L && Number.isFinite(L.partFor) && (L.parts || L.partAll) && typeof _ambPartAttr === 'function')
    ? _ambPartAttr(L.partFor | 0) : '');
  const LANEH = 46;                                     // a lane's height
  // ── VOICES (2026-10-16, user: "it needs to be clear which voice the note presses
  // are writing to, also there needs to be better color coding") ─────────────────
  // A lane IS a voice — one note at a time — and each voice has its own colour, the
  // same on its lane number, its chips and the "Writing to" chip. A run stores its
  // voice (`[start, len, voice]`, 1-based, the normalizer keeps it; the engine plays
  // by pitch and never reads it). Keys, ✎ Step and ● Live write to ONE target voice
  // (`P.voice`) and replace only what that voice already holds; keys pressed
  // together spread up the voices as a chord. The part's own hue moves to the
  // block's edge, so a chip's colour has exactly one meaning.
  const VOICE_COL = ['#5eead4', '#f5b04a', '#a78bfa', '#f472b6', '#60a5fa', '#a3e635', '#fb923c', '#e879f9'];
  const vCol = (i) => VOICE_COL[((i | 0) % VOICE_COL.length + VOICE_COL.length) % VOICE_COL.length];
  const vRun = (start, len, li) => (li >= 0 && li < 7 ? [start, len, li + 1] : [start, len]);
  const runVoice = (r) => { const v = r && (r[2] | 0); return v >= 1 ? v - 1 : -1; };   // 0-based, -1 = none

  let P = null;   // { E, id, root, mode, cur, oct, hist:{u,r}, say, lanes, pins, sel, want, followCur }
  const layer = () => (P && P.E && (P.E.getCfg().layers || []).find((x) => x && x.id === P.id)) || null;
  const isKit = (L) => ((L && L.instrument) || {}).voice === 'kit';
  const playingNow = () => !!(P && P.E && P.E.timer);
  // THE BUTTON'S STATE (2026-10-16, user: "play needs to be stateful, react when
  // clicked, turn into a stop button"): it flips the moment it is pressed — the
  // transport can take a moment to start — and then follows the REAL state, which
  // the playhead loop watches (a start or stop from anywhere else repaints it too).
  const xportShows = () => (P && P.xportWant != null ? P.xportWant : playingNow());
  const cellsOf = (L) => Math.max(1, ((L.part.rhythm || {}).steps | 0) || V2.gridCells(L));
  // the grid is a NOTE VALUE (16 = sixteenths); the bar holds `V2.barCells` of
  // them in the song's meter (12 sixteenths in 3/4)
  const gvOf = (L) => Math.max(1, V2.gridPerBar(L) | 0);
  const spbOf = (L) => V2.barCells(gvOf(L));
  const onBeat = (i, spb) => V2.meterBeatIndex((i % spb) / spb * V2.barQ()) >= 0;
  const beatNo = (i, spb) => { const q = (i % spb) / spb * V2.barQ(), bs = V2.meterBeats(); let at = 0, k = 0; for (; k < bs.length - 1; k++) { if (q < at + bs[k] - 1e-6) break; at += bs[k]; } return k; };
  const barsOf = (L) => Math.max(1, Math.ceil(cellsOf(L) / spbOf(L) - 1e-9));
  // HOW MANY STEPS ON SCREEN: a bar (two, wide) — halved until a step is a finger wide
  // (~34 px), so 1/16 on a phone pages by half-bars at ~37 px a step instead of 21
  function pageOf(L) {
    const spb = spbOf(L), gut = isKit(L) ? 92 : 52, avail = Math.max(120, window.innerWidth - gut);
    let n = spb * (window.innerWidth > window.innerHeight && window.innerWidth > 600 ? 2 : 1);
    while (n > 4 && n % 2 === 0 && avail / n < 34) n /= 2;
    return Math.max(1, n);
  }

  // ── what the grid holds, read off the store ─────────────────────────────────
  function rowsOf(L) { const t = L.part.pitch || {}; return (t.kind === 'grid' && t.rows) ? t.rows : null; }
  // a run by pitch and start — in the stored rows, or (a rule-driven pattern, before its
  // first edit writes rows) in what it plays
  const runOf = (L, m, start) => {
    const rw = rowsOf(L);
    if (rw) { const row = rw[String(m)]; return row ? (row.c || []).find((r) => (r[0] | 0) === start) : null; }
    // eslint-disable-next-line no-use-before-define
    const pr = pitchedRuns(L)[m]; return pr ? pr.find((r) => (r[0] | 0) === start) : null;
  };
  // the runs a PITCHED pattern plays, whatever drives it — rows if it has them, else
  // what it actually plays, snapped to the steps (shown, not stored, until you edit)
  function pitchedRuns(L, E0) {
    const rw = rowsOf(L), out = {};
    if (rw) { Object.keys(rw).forEach((k) => { out[k | 0] = ((rw[k] && rw[k].c) || []).map((r) => (r[2] ? [r[0] | 0, Math.max(1, r[1] | 0), r[2] | 0] : [r[0] | 0, Math.max(1, r[1] | 0)])); }); return out; }
    const E = E0 || (P && P.E), cfg = E.getCfg(), cells = cellsOf(L);
    let cyc = 4; try { cyc = V2.cycleSec(L, cfg); } catch (e) {}
    // AT THE PART'S OWN CLOCK, not at zero: a rule's pitch is a function of the
    // chord at the note's onset, and `cycleStart: 0` resolved a per-part layer
    // against the top of the whole progression — so the grid drew (and the first
    // edit WROTE INTO ROWS) pitches its playback, which starts at the part, never
    // plays. The card's drawing asks `chordAnchor` for exactly this reason.
    let cs0 = 0; try { cs0 = V2.chordAnchor ? (+V2.chordAnchor(E, cfg, L) || 0) : 0; } catch (e) { cs0 = 0; }
    let ns = [];
    try { ns = V2.withEdit(() => V2.withTake(V2.pinOf(L), () => V2.notesFor(L, { E, cfg, key: 'v2:' + L.id, cycleStart: cs0, cycleSec: cyc }))) || []; } catch (e) { ns = []; }
    ns.forEach((n) => {
      if (!(n && n.freq > 0)) return;
      const nat = n.at - cs0;
      if (!(nat >= 0 && nat < cyc)) return;
      const m = Math.round(69 + 12 * Math.log2(n.freq / 440));
      const st = clamp(Math.round(nat / cyc * cells), 0, cells - 1);
      const ln = clamp(Math.max(1, Math.round((n.durMs || 0) / 1000 / cyc * cells)), 1, cells - st);
      const row = out[m] || (out[m] = []);
      if (!row.some((q) => st < q[0] + q[1] && q[0] < st + ln)) row.push([st, ln]);
    });
    return out;
  }
  // FIRST EDIT: a pitch RULE becomes rows, from exactly what it plays
  function ensureRows(L) {
    if (rowsOf(L)) return;
    const runs = pitchedRuns(L), rows = {};
    Object.keys(runs).forEach((m) => { if (runs[m].length) rows[String(m)] = { c: runs[m].map((r) => r.slice()) }; });
    L.part.pitch = Object.assign({}, L.part.pitch || {}, { kind: 'grid', rows });
    // …and STRAIGHT: what is written here plays as written (the Generate sheet's
    // Plays ▸ Loose is the way to ask for wobble)
    L.part.rhythm = Object.assign({}, L.part.rhythm || {}, { kind: 'drawn', straight: true });
  }
  function lanesOf(L) {
    const r = L.part.rhythm || (L.part.rhythm = {});
    if (!Array.isArray(r.lanes)) r.lanes = [];
    return r.lanes;
  }

  // ── history and commit ──────────────────────────────────────────────────────
  function snap(L) { return JSON.stringify(L.part); }
  // every step a note starts on — the drawn rows, else the rhythm's own onset list
  function onsetSteps(L) {
    const rw = (L.part.pitch && L.part.pitch.kind === 'grid' && L.part.pitch.rows) || {}, out = new Set();
    Object.keys(rw).forEach((k) => ((rw[k] && rw[k].c) || []).forEach((r) => out.add(r[0] | 0)));
    if (!out.size) ((L.part.rhythm && L.part.rhythm.cells) || []).forEach((c, i) => { if (c) out.add(i); });
    return [...out].sort((a, b) => a - b);
  }
  function beginEdit(L) { P.hist.u.push(snap(L)); if (P.hist.u.length > 80) P.hist.u.shift(); P.hist.r = []; }
  function commit(L) {
    const E = P.E;
    try { if (typeof persistWorkspace === 'function') persistWorkspace(); } catch (e) {}
    try { E.getCfg(); } catch (e) {}
    // a playing layer hears the edit now, not a cycle later (the Roll editor's re-anchor)
    try {
      if (E.timer && (typeof _ambLiveApplyOK !== 'function' || _ambLiveApplyOK(E))) {
        if (typeof cancelBloomFutureVoices === 'function') cancelBloomFutureVoices('v2:' + (L.id | 0), Tone.now());
        if (E._v2Phase) delete E._v2Phase['v2:' + (L.id | 0)];
      }
    } catch (e) {}
    paint();
  }
  function histStep(dir) {
    const L = layer(); if (!L) return;
    const from = dir < 0 ? P.hist.u : P.hist.r, to = dir < 0 ? P.hist.r : P.hist.u;
    if (!from.length) return;
    to.push(snap(L));
    const j = JSON.parse(from.pop());
    Object.keys(L.part).forEach((k) => { delete L.part[k]; });
    Object.assign(L.part, j);
    commit(L);
  }
  // a short taste of a pitch, in the layer's own sound
  function hear(L, m) {
    try { const hnd = V2.auditionStart(P.E, L, m); if (hnd && hnd.release) setTimeout(() => { try { hnd.release(); } catch (e) {} }, 220); } catch (e) {}
  }

  // ── the picture ─────────────────────────────────────────────────────────────
  function paint() {
    if (!P) return;
    const L = layer(); if (!L) { close(); return; }
    const kit = isKit(L), cells = cellsOf(L), spb = spbOf(L), nb = barsOf(L), page = pageOf(L);
    let keyName = '';
    try { keyName = (V2.keyLabelAt && V2.keyLabelAt(P.E, P.E.getCfg(), 0)) || ''; } catch (e) {}
    let spc = null;
    try { spc = V2.scaleAt(P.E, P.E.getCfg(), 0, L); } catch (e) { spc = null; }
    let h = '';
    // header
    h += '<div class="pe-head"><button type="button" class="pe-done" data-pe="done">Done</button>'
      + '<span class="pe-title"><b>' + esc(L.name || ('Layer ' + L.id)) + '</b><small>▦ Pattern' + (kit ? ' · drums' : (keyName ? ' · Key: ' + esc(keyName) : '')) + '</small></span>'
      // ⏱ TIME — the part's Cycle · Bars · Speed (♯ Tweaks' old Time rows), over this editor
      // ⋯ — ⏱ Length & speed, and ▷ PREVIEW (this layer alone, one pass). Preview is not
      // Play, so it is not the ▶: the two looked identical (2026-10-17, user: "is this play
      // button a play button … or a Preview button? we need clear separation")
      + '<button type="button" class="pe-ib" data-pe="more" aria-haspopup="menu" aria-label="More" title="Length & speed, Preview this layer">⋯</button>'
      // ♩ THE CLICK — armed here, it sounds in time while the music plays (03-audio-bus-fx)
      // ♩ A MENU: ✓ Click track · ✓ Count-in — lit while the click is on, ⁴ while count-in is
      + (() => { const on = (typeof isMetronomeOn === 'function') && isMetronomeOn(), ci = (typeof getCountIn === 'function') && getCountIn();
          return '<button type="button" class="pe-ib pe-click' + (on ? ' on' : '') + '" data-pe="click" aria-haspopup="menu" aria-label="Click track and count-in" title="Click track and count-in">♩' + (ci ? '<sup>4</sup>' : '') + '</button>'; })()
      + '<button type="button" class="pe-ib' + (P.hist.u.length ? '' : ' pe-dim') + '" data-pe="undo" aria-label="Undo">↶</button>'
      + '<button type="button" class="pe-ib' + (P.hist.r.length ? '' : ' pe-dim') + '" data-pe="redo" aria-label="Redo">↷</button>'
      // ▶ PLAY — the transport: every layer, keeping going; the count-in applies and the
      // playhead follows it. ■ while playing.
      + '<button type="button" class="pe-ib pe-play' + (xportShows() ? ' on' : '') + '" data-pe="xport" aria-pressed="' + xportShows() + '" aria-label="' + (xportShows() ? 'Stop' : 'Play') + '" title="' + (xportShows() ? 'Stop' : 'Play — every layer, and it keeps going') + '">' + (xportShows() ? '■' : '▶') + '</button></div>';
    // tools
    h += '<div class="pe-tools"><span class="pe-seg" role="group" aria-label="What a tap does">'
      + '<button type="button" data-pe="mode" data-k="draw" class="' + (P.mode === 'draw' ? 'on' : '') + '" aria-pressed="' + (P.mode === 'draw') + '">✎ Draw</button>'
      + '<button type="button" data-pe="mode" data-k="edit" class="' + (P.mode === 'edit' ? 'on' : '') + '" aria-pressed="' + (P.mode === 'edit') + '">◎ Edit</button>'
      + '<button type="button" data-pe="mode" data-k="compose" class="' + (P.mode === 'compose' ? 'on' : '') + '" aria-pressed="' + (P.mode === 'compose') + '">⌨ Compose</button></span>'
      + '<label class="pe-gridsel">⊞ <select data-pe="grid" aria-label="Steps a bar">'
      + (V2.GRIDS || []).map(([v, lab]) => '<option value="' + v + '"' + (v === gvOf(L) ? ' selected' : '') + '>' + esc(lab) + '</option>').join('') + '</select></label>'
      // 🗑 CLEAR ALL — every step of this pattern (this part's, on a per-part layer); one ↶ Undo
      + '<button type="button" class="pe-clrall" data-pe="clrall" title="Clear every step of this pattern — ↶ Undo brings it back">🗑 Clear all</button></div>';
    // compose panel
    if (P.mode === 'compose') {
      h += '<div class="pe-comp">' + liveRowHTML(L) + (kit ? '' : voiceRowHTML(L));
      if (kit) {
        h += '<div class="pe-pads">' + (V2.LANE_NAMES || []).map((nm, li) => '<button type="button" class="pe-pad" data-pe="pad" data-li="' + li + '" style="background:' + LANE_COL[li % LANE_COL.length] + '">' + esc(nm) + '</button>').join('') + '</div>';
      } else {
        h += '<div class="pe-keys"><div class="pe-krows">';
        [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11]].forEach((row) => {
          h += '<div class="pe-krow">' + row.map((pc) => '<button type="button" class="pe-key' + (isBlack(pc) ? ' blk' : '') + '" data-pe="key" data-pc="' + pc + '">' + NM[pc] + '</button>').join('') + '</div>';
        });
        h += '</div><div class="pe-oct"><button type="button" class="pe-ib" data-pe="oct" data-d="1" aria-label="Octave up">▲</button><span>' + P.oct + '</span><button type="button" class="pe-ib" data-pe="oct" data-d="-1" aria-label="Octave down">▼</button></div></div>';
      }
      h += '<div class="pe-crow"><button type="button" class="pe-cb" data-pe="rest">Rest ▸</button><button type="button" class="pe-cb" data-pe="back">◂ Back</button>'
        + '<button type="button" class="pe-cb" data-pe="nbar">⤸ Bar</button><button type="button" class="pe-cb pe-del" data-pe="clrstep" aria-label="Clear this step">⌫ Clear</button></div></div>';
    }
    // ── THE GRID, ONE BLOCK PER CHANGE (2026-10-06, user: "lay out the Pattern editor one
    // row per change too") — or per bar with no changes, the card's own layout, scrolling
    // DOWN instead of paging sideways. A change longer than a finger-sized row (`page`
    // steps) wraps onto more rows inside its block; every row shares one step width, so a
    // step lines up down the page. Each row is its own `.pe-grid` (`data-c0`), and a hold
    // that crosses a row edge carries on in the next.
    const lanes = kit ? null : laneSplit(pitchedRuns(L));
    const nLanes = kit ? (V2.LANE_NAMES || []).length : Math.max(1, lanes.length, P.want | 0, (P.voice | 0) + 1);
    P.lanes = lanes;
    const lanesK = kit ? lanesOf(L) : null;
    const cw = 100 / page;
    let segs = null;
    try { const cm = V2.changeSpans ? V2.changeSpans(P.E, L) : null; if (cm && cm.length > 1) segs = cm.map((c) => ({ a: Math.round(c.f0 * cells), z: Math.round(c.f1 * cells), nm: c.nm })).filter((g) => g.z > g.a); } catch (e) { segs = null; }
    if (!segs || !segs.length) segs = Array.from({ length: nb }, (_, i) => ({ a: i * spb, z: Math.min(cells, (i + 1) * spb), nm: 'Bar ' + (i + 1) }));
    const where = (st) => (Math.floor(st / spb) + 1) + '.' + (beatNo(st, spb) + 1);
    h += '<div class="pe-body">';
    segs.forEach((g, gi) => {
      for (let a0 = g.a; a0 < g.z; a0 += page) {
        const z0 = Math.min(g.z, a0 + page), cols = z0 - a0;
        h += '<div class="pe-blk">' + (a0 === g.a ? '<div class="pe-seghd"><b>' + esc(g.nm || ('Change ' + (gi + 1))) + '</b><span>' + where(a0) + '</span></div>' : '<div class="pe-seghd pe-segcont"><span>' + where(a0) + '</span></div>');
        h += '<div class="pe-segrow"><div class="pe-gutcol' + (kit ? ' kit' : ' v') + '">';
        for (let li = 0; li < nLanes; li++) {
          h += kit ? '<span class="pe-lane" style="height:' + LANEH + 'px"><i style="background:' + LANE_COL[li % LANE_COL.length] + '"></i>' + esc((V2.LANE_NAMES || [])[li] || '') + '</span>'
            : '<button type="button" class="pe-lane pe-vlane' + (li === (P.voice | 0) ? ' pe-target' : '') + '" data-pe="voice" data-v="' + li + '" style="height:' + LANEH + 'px;--vc:' + vCol(li) + '" aria-label="Voice ' + (li + 1) + (li === (P.voice | 0) ? ', being written to' : ' — tap to write to it') + '" title="Voice ' + (li + 1) + ' — tap to write to it"><i></i>' + (li + 1) + '</button>';
        }
        h += '</div><div class="pe-grid" data-c0="' + a0 + '" data-cols="' + cols + '" data-rows="' + nLanes + '" data-rowh="' + LANEH + '" style="height:' + (nLanes * LANEH) + 'px">' + gridBg(nLanes, LANEH, page, a0, spb, null, null, cols)
          // (as wide as the steps this row holds — a short block on a wide screen leaves
          // the rest of the row empty, and the tint must stop where the steps do)
          + (kit ? '' : '<span class="pe-tgtrow" style="top:' + ((P.voice | 0) * LANEH) + 'px;height:' + LANEH + 'px;width:' + (cols / page * 100) + '%;--vc:' + vCol(P.voice | 0) + '"></span>');
        for (let li = 0; li < nLanes; li++) {
          const col = kit ? LANE_COL[li % LANE_COL.length] : vCol(li);
          for (let k = 0; k < cols; k++) {
            const st = a0 + k; let x = 'left:calc(' + (k * cw) + '% + 2px);width:calc(' + cw + '% - 4px);top:' + (li * LANEH + 5) + 'px;height:' + (LANEH - 10) + 'px';
            let cls = 'pe-st0', lab = '', bg = '';
            if (kit) {
              if ((lanesK[li] || [])[st]) {
                cls = 'pe-st1'; bg = col;
                const fx = (((L.part.rhythm || {}).cellFx) || {})[li + ':' + st];
                if (fx && Number.isFinite(fx.c) && fx.c < 100) cls += ' pe-chance';
                if (fx && fx.t) lab = (fx.t > 0 ? '+' : '') + fx.t;
                if (P.sel && P.sel.kit && P.sel.li === li && P.sel.col === st) cls += ' pe-sel';
              }
            } else {
              const n = (lanes[li] || []).find((q) => st >= q.s && st < q.s + q.l);
              if (n) {
                bg = col;
                const first = st === n.s || k === 0, last = st === n.s + n.l - 1 || k === cols - 1;
                // a HOLD is one bar of joined chips: no gap where it continues
                if (n.l > 1 && !(first && last)) {
                  const L0 = first ? 2 : 0, R0 = last ? 2 : 0;
                  x = 'left:calc(' + (k * cw) + '% + ' + L0 + 'px);width:calc(' + cw + '% - ' + (L0 + R0) + 'px);top:' + (li * LANEH + 5) + 'px;height:' + (LANEH - 10) + 'px';
                }
                cls = 'pe-st1' + (n.l > 1 ? (first ? ' cs' : (last ? ' ce' : ' cm')) : '') + (spc && !spc[((n.m % 12) + 12) % 12] ? ' ook' : '');   // outside the key: amber edge
                if (first) lab = nameOf(n.m) + (st !== n.s ? '…' : '');
                if (P.sel && !P.sel.kit && P.sel.m === n.m && P.sel.start === n.s) cls += ' pe-sel';
              }
            }
            h += '<span class="pe-st ' + cls + '" data-st="' + st + '" style="' + x + (bg ? ';background:' + bg : '') + '">' + esc(lab) + '</span>';
          }
        }
        if (P.mode === 'compose' && P.cur >= a0 && P.cur < z0) h += '<span class="pe-cursor" style="left:' + ((P.cur - a0) * cw) + '%;width:' + cw + '%"></span>';
        h += '</div></div></div>';
      }
    });
    if (!kit) h += '<button type="button" class="pe-addlane" data-pe="addlane">＋ Lane</button>';
    h += '</div>';
    // ── THE STEP PANEL: the selected step's own controls ──
    if (P.mode === 'edit') h += stepPanelHTML(L, kit);
    else if (P.sel) P.sel = null;
    // the foot: what just happened
    h += '<div class="pe-foot"><span class="pe-where">' + nb + ' bar' + (nb === 1 ? '' : 's') + ' · ' + spb + ' steps a bar' + (P.say ? ' · <b>' + esc(P.say) + '</b>' : '') + '</span></div>';
    const sc = P.root.querySelector('.pe-body'), top = sc ? sc.scrollTop : null;
    // THE MODE HAS A COLOUR (2026-10-19, user: "Draw/Edit/Compose should be colour-coded,
    // so the highlight changes depending on the mode") — the lit mode button and the target
    // lane's outline wear it, so the grid says what a touch will do. Hues kept apart from
    // the voice palette's teal / amber / violet; the voices keep their chips and numbers.
    const MODE_COL = { draw: '#38bdf8', edit: '#facc15', compose: '#4ade80' };
    P.root.innerHTML = '<div class="pe pe-m-' + (P.mode || 'draw') + '" style="--mc:' + (MODE_COL[P.mode] || MODE_COL.draw) + '"' + (kit ? '' : partAttrOf(L)) + '>' + h + '</div>';
    P._ph = undefined;                     // the playhead re-lights on the fresh chips
    const sc2 = P.root.querySelector('.pe-body');
    if (sc2 && top != null) sc2.scrollTop = top;
    // the compose cursor stays in view as it walks down the page
    if (P.mode === 'compose' && P.followCur) {
      P.followCur = false;
      const cu = P.root.querySelector('.pe-cursor');
      if (cu && sc2) { const r1 = cu.getBoundingClientRect(), r0 = sc2.getBoundingClientRect(); if (r1.top < r0.top || r1.bottom > r0.bottom) sc2.scrollTop += (r1.top - r0.top) - sc2.clientHeight / 3; }
    }
  }
  // ── ● LIVE — A LOOPER IN COMPOSE (2026-10-16) ─────────────────────────────
  // user: "add a live compose switch … start playback while in the editor, then
  // play notes and they get recorded to the content as it plays, playing back on
  // subsequent passes what has been recorded as of the end of the previous pass
  // (like a basic looper pedal), also allow user to just loop part from this
  // editor with a checkbox".
  // THE REAL TRANSPORT, not ▶ Preview (one pass of this layer, alone): you play
  // over the chords and the other layers, and ↻ Loop is the arrangement's own
  // part loop (`E._partLoop`, the ⋯ ▸ Loop this part store). A press is placed
  // where it was HEARD (`V2.cyclePosNow`, the playhead's own clock), snapped to
  // the grid; how long the key is held is the note's length. Overdub: what you
  // play is ADDED, a note at the same pitch and step replacing the old one.
  // WHEN IT SOUNDS: each note is written the moment you press (see `liveDown`) and
  // plays from the next pass — it was played behind the scheduler, so the next
  // window is the first that can hold it. Each pass is one ↶ Undo.
  function loopPartOf(L) {
    const cfg = P.E.getCfg(), ps = (cfg.prog && Array.isArray(cfg.prog.parts)) ? cfg.prog.parts : [];
    if (!ps.length) return null;
    const pi = (Number.isFinite(L.partFor) && (L.parts || L.partAll)) ? (L.partFor | 0)
      : (Number.isFinite(P.E._curPart) ? (P.E._curPart | 0) : 0);
    if (pi < 0 || pi >= ps.length) return null;
    let nm = ps[pi].name || ('Part ' + (pi + 1));
    try { if (typeof _ambPartLabel === 'function') nm = _ambPartLabel(cfg, pi); } catch (e) {}
    return { pi, nm };
  }
  // WRITING TO — the target voice, in its colour, beside the others and a new one
  function voiceRowHTML(L) {
    const n = Math.max(1, (P.lanes || []).length, P.want | 0, (P.voice | 0) + 1), cur = P.voice | 0;
    let h = '<div class="pe-vrow"><span class="pe-vlab">Writing to</span>';
    for (let i = 0; i < Math.min(7, n); i++) {
      h += '<button type="button" class="pe-vchip' + (i === cur ? ' on' : '') + '" data-pe="voice" data-v="' + i + '" style="--vc:' + vCol(i) + '" aria-pressed="' + (i === cur) + '"><i></i>Voice ' + (i + 1) + '</button>';
    }
    if (n < 7) h += '<button type="button" class="pe-vchip pe-vnew" data-pe="voice" data-v="' + n + '" style="--vc:' + vCol(n) + '">＋ Voice</button>';
    return h + '</div>';
  }
  function liveRowHTML(L) {
    const pl = loopPartOf(L), looping = !!(pl && Number.isFinite(P.E._partLoop) && (P.E._partLoop | 0) === pl.pi);
    // ● RECORD IS PLAY + RECORD IN ONE PRESS (2026-10-16, user: "the Live button should
    // just be a record/play in one button") — it starts the transport (count-in first,
    // if on) and records; recording, it is ■ Stop and ends both. ▶ Play listens without
    // recording; pressed while recording it PUNCHES OUT (the music plays on), and
    // ● Record pressed while just playing punches IN.
    const rec = !!P.live && xportShows();
    return '<div class="pe-live">'
      + '<button type="button" class="pe-cb pe-livebtn' + (rec ? ' on' : '') + '" data-pe="live" aria-pressed="' + rec + '" title="Play and record — what you play is written as it plays and sounds from the next pass">' + (rec ? '■ Stop' : '● Record') + '</button>'

      + (pl ? '<label class="pe-loopchk"><input type="checkbox" data-pe="ploop"' + (looping ? ' checked' : '') + '><span>↻ Loop ' + esc(pl.nm) + '</span></label>' : '')
      + (rec ? '<span class="pe-livest rec">● REC → ' + (isKit(L) ? 'drums' : 'Voice ' + ((P.voice | 0) + 1)) + '</span>' : '')
      + '</div>';
  }
  // A LIVE PRESS IS WRITTEN THE MOMENT IT HAPPENS (2026-10-16, user: "i can't tell
  // where notes go or when they go … there's a lag between pressing … and the note
  // showing up"). It used to wait for the end of the pass. It no longer needs to: a
  // note placed where it was HEARD is behind the scheduler, so a LIGHT commit (no
  // re-anchor) is picked up on the next pass by itself — the looper's own rule.
  // The chip appears on the press, in the target voice's colour; the release sets
  // its length. One ↶ Undo per pass.
  function liveDown(ev, kb) {
    const L = layer(); if (!L) return false;
    const at = V2.cyclePosNow ? V2.cyclePosNow(P.E, L, 0) : null;
    if (!at) return false;                              // not sounding yet: the plain write-at-cursor
    const kit = isKit(L), cells = cellsOf(L);
    const start = Math.round(at.f * cells) % cells;
    if (P.rec.undoPass !== at.pass) { beginEdit(L); P.rec.undoPass = at.pass; }
    const hold = { kit, f0: at.f, pass: at.pass, start };
    if (kit) {
      hold.li = +kb.getAttribute('data-li');
      try { if (V2.hitLane) V2.hitLane(P.E, L, hold.li); } catch (e) {}
      const row = lanesOf(L)[hold.li] || (lanesOf(L)[hold.li] = []); row[start] = 1;
      P.say = '● ' + ((V2.LANE_NAMES || [])[hold.li] || 'Hit') + ' at step ' + (start + 1);
    } else {
      hold.m = clamp((P.oct + 1) * 12 + (+kb.getAttribute('data-pc')), 0, 127);
      hear(L, hold.m);
      // keys pressed TOGETHER spread up the voices as a chord
      const lr = P.rec.lastDown, chord = lr && Date.now() - lr.t < 90 && lr.start === start;
      hold.li = chord ? clamp(lr.li + 1, 0, 6) : (P.voice | 0);
      P.rec.lastDown = { t: Date.now(), start, li: hold.li };
      ensureRows(L);
      clearVoice(L, hold.li, start, start + 1);
      const rows = L.part.pitch.rows, row = rows[String(hold.m)] || (rows[String(hold.m)] = { c: [] });
      row.c = row.c.filter((r) => !(start >= r[0] && start < r[0] + r[1]));
      row.c.push(vRun(start, 1, hold.li));
      P.pins[hold.m + ':' + start] = hold.li;
      P.say = '● ' + nameOf(hold.m) + ' → Voice ' + (hold.li + 1) + ' at step ' + (start + 1);
    }
    P.liveTook = true;                                  // the click that follows must not write too
    liteCommit();
    const up = () => {
      document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
      if (!P || hold.kit) return;
      const L2 = layer(); if (!L2) return;
      const cells2 = cellsOf(L2), a2 = V2.cyclePosNow(P.E, L2, 0);
      const durF = !a2 ? 0 : (a2.pass === hold.pass ? a2.f - hold.f0 : (1 - hold.f0) + a2.f);
      const len = clamp(Math.round(durF * cells2), 1, cells2 - hold.start);
      if (len <= 1) return;                             // a tap stays one step
      const rows = (L2.part.pitch || {}).rows || {}, row = rows[String(hold.m)];
      const run = row && (row.c || []).find((r) => (r[0] | 0) === hold.start); if (!run) return;
      clearVoice(L2, hold.li, hold.start + 1, hold.start + len);   // the hold takes its own voice's steps
      run[1] = len;
      liteCommit();
    };
    document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
    return true;
  }
  // ✎ ONE STEP (2026-10-06, user: "user needs to be able to edit individual steps (notes,
  // length, etc)"). A tap on a sounding chip SELECTS it; this panel edits it. Pitched: its
  // note (scale step / half-step), its length, its place, ⧉ and 🗑 — all in the rows the
  // pattern already stores. Drums: how often it sounds and its tune (the kit's `cellFx`).
  function selValid(L) {
    const s0 = P.sel; if (!s0) return false;
    if (s0.kit) return !!((lanesOf(L)[s0.li] || [])[s0.col]);
    return !!runOf(L, s0.m, s0.start);
  }
  function stepPanelHTML(L, kit) {
    if (!selValid(L)) { P.sel = null; return ''; }
    const s0 = P.sel, spb = spbOf(L);
    const where = 'bar ' + (Math.floor((kit ? s0.col : s0.start) / spb) + 1) + ' · step ' + (((kit ? s0.col : s0.start) % spb) + 1);
    const b = (a, lab, aria, extra) => '<button type="button" class="pe-sb' + (extra || '') + '" data-pe="' + a + '"' + (aria ? ' aria-label="' + aria + '"' : '') + '>' + lab + '</button>';
    let h = '<div class="pe-step"><div class="pe-sthead"><b>' + esc(kit ? ((V2.LANE_NAMES || [])[s0.li] || 'Drum') : nameOf(s0.m)) + '</b><span>' + where + '</span>'
      + b('sx', '✕', 'Done with this step', ' pe-sx') + '</div>';
    // APPLY TO — this step, or every step at once (♯ Tweaks' old layer-wide values,
    // per step). Drums: the whole LANE, since each lane is its own instrument.
    h += '<div class="pe-strow"><span>Apply to</span><div class="pe-seg" role="group" aria-label="Apply to">'
      + '<button type="button" data-pe="pscope" data-k="one" class="' + (P.allSteps ? '' : 'on') + '" aria-pressed="' + !P.allSteps + '">' + (kit ? 'This hit' : 'This step') + '</button>'
      + '<button type="button" data-pe="pscope" data-k="all" class="' + (P.allSteps ? 'on' : '') + '" aria-pressed="' + !!P.allSteps + '">' + (kit ? 'Whole lane' : 'All steps') + '</button></div></div>';
    if (kit) {
      const fx = (((L.part.rhythm || {}).cellFx) || {})[s0.li + ':' + s0.col] || {}, c = Number.isFinite(fx.c) ? fx.c : 100, t = fx.t | 0;
      h += '<div class="pe-strow"><span>Plays</span>' + [100, 75, 50, 25].map((v) => '<button type="button" class="pe-sb pe-seg1' + (c === v ? ' on' : '') + '" data-pe="kchance" data-v="' + v + '">' + (v === 100 ? 'always' : v + '%') + '</button>').join('') + '</div>'
        + '<div class="pe-strow"><span>Tune</span>' + b('ktune', '−', 'Tune down a semitone', '" data-d="-1') + '<b class="pe-num">' + (t > 0 ? '+' : '') + t + '</b>' + b('ktune', '+', 'Tune up a semitone', '" data-d="1') + '<i>semitones</i></div>'
        + '<div class="pe-strow">' + b('sdel', '🗑 Remove', null, ' pe-del') + '</div>';
    } else {
      const run = runOf(L, s0.m, s0.start);
      // ⌨ SET NOTE — the keyboard (2026-10-17, user: "Edit should have the note grid and
      // allow user to press and choose a new note"): whatever key you press becomes this
      // step's note, heard as it lands; the selection stays, so the next press replaces
      // it again. The octave follows the selected note until ▲▼ moves it.
      const sOct = Number.isFinite(P.selOct) ? P.selOct : Math.floor(s0.m / 12) - 1;
      h += '<div class="pe-keys pe-setkeys"><div class="pe-krows">';
      [[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10, 11]].forEach((row) => {
        h += '<div class="pe-krow">' + row.map((pc) => {
          const m = (sOct + 1) * 12 + pc, on = m === s0.m;
          return '<button type="button" class="pe-key' + (isBlack(pc) ? ' blk' : '') + (on ? ' pe-keyon' : '') + '" data-pe="setnote" data-pc="' + pc + '" aria-pressed="' + on + '">' + NM[pc] + '</button>';
        }).join('') + '</div>';
      });
      h += '</div><div class="pe-oct"><button type="button" class="pe-ib" data-pe="setoct" data-d="1" aria-label="Octave up">▲</button><span>' + sOct + '</span><button type="button" class="pe-ib" data-pe="setoct" data-d="-1" aria-label="Octave down">▼</button></div></div>';
      h += '<div class="pe-strow"><span>Note</span>' + b('snote', '▼', 'Down a scale step', '" data-d="-1') + b('snote', '▲', 'Up a scale step', '" data-d="1')
        + b('shalf', '−½', 'Down a half-step', '" data-d="-1') + b('shalf', '+½', 'Up a half-step', '" data-d="1') + '</div>'
        + '<div class="pe-strow"><span>Length</span>' + b('slen', '−', 'Shorter', '" data-d="-1') + '<b class="pe-num">' + run[1] + ' step' + (run[1] === 1 ? '' : 's') + '</b>' + b('slen', '+', 'Longer', '" data-d="1') + '</div>'
        + '<div class="pe-strow"><span>Move</span>' + b('smove', '◀', 'A step earlier', '" data-d="-1') + b('smove', '▶', 'A step later', '" data-d="1')
        + b('sdup', '⧉ Dup', 'Copy it to right after itself') + b('sdel', '🗑', 'Remove it', ' pe-del') + '</div>';
      // ♫ A STEP CAN PLAY A CHORD (restored 2026-10-15). On a pattern the rows ARE the
      // material, so a chord is more rows starting on this step — stacked in thirds of
      // the key above the selected note, at its length. The count reads back what is
      // there: how many notes start on this step.
      const nAt = notesStartingAt(L, s0.start).length;
      h += '<div class="pe-strow"><span>Chord</span>' + [1, 2, 3, 4].map((v) => '<button type="button" class="pe-sb pe-seg1' + (nAt === v ? ' on' : '') + '" data-pe="schord" data-v="' + v + '">' + (v === 1 ? 'one note' : v + ' notes') + '</button>').join('') + '</div>';
      // ▦ THE STEP'S OWN PLAYS · LEVEL · RATCHET — `timing.odds` / `svel` / `srat`
      const tm = L.part.timing || {}, k0 = String(s0.start);
      const pc = Number.isFinite((tm.odds || {})[k0]) ? tm.odds[k0] : 100;
      const lv = Number.isFinite((tm.svel || {})[k0]) ? tm.svel[k0] : 100;
      const rt = Number.isFinite((tm.srat || {})[k0]) ? tm.srat[k0] : 1;
      h += '<div class="pe-strow"><span>Plays</span>' + [100, 75, 50, 25].map((v) => '<button type="button" class="pe-sb pe-seg1' + (pc === v ? ' on' : '') + '" data-pe="schance" data-v="' + v + '">' + v + '%</button>').join('') + '</div>'
        + '<div class="pe-strow"><span>Level</span>' + b('svel', '−', 'Quieter', '" data-d="-10') + '<b class="pe-num">' + lv + '%</b>' + b('svel', '+', 'Louder', '" data-d="10') + '</div>'
        + '<div class="pe-strow"><span>Ratchet</span>' + [1, 2, 3, 4].map((v) => '<button type="button" class="pe-sb pe-seg1' + (rt === v ? ' on' : '') + '" data-pe="srat" data-v="' + v + '">×' + v + '</button>').join('') + '</div>';
    }
    return h + '</div>';
  }
  // the notes that START on a step, low to high — a chord is several of them
  function notesStartingAt(L, start) {
    const runs = pitchedRuns(L), out = [];
    Object.keys(runs).forEach((m) => { if ((runs[m] || []).some((r) => (r[0] | 0) === start)) out.push(m | 0); });
    return out.sort((a, b) => a - b);
  }
  // one edit of the selected PITCHED run: take it out, change it, put it back (by value)
  function editSel(L, fn, opt) {
    // APPLY TO ▸ ALL STEPS (2026-10-18, user: "All steps doesn't seem to be working") —
    // it reached only Plays / Level / Ratchet; Note, Set note, Length and Move now take it
    // too. 🗑 passes `one`: a delete stays the selected step's (Clear all is its own door).
    if (P.allSteps && !(opt && opt.one)) { editAll(L, fn); return; }
    const s0 = P.sel, run = runOf(L, s0.m, s0.start); if (!run) return;
    beginEdit(L);
    ensureRows(L);
    // THE CHANGE FIRST, THE ROWS AFTER: working it out can read the config (a scale step
    // asks the key), and that normalize REPLACES `rows` — a copy taken before it is stale
    const nx = fn({ m: s0.m, start: s0.start, len: run[1] }, cellsOf(L));
    if (!nx) { refuse(P.why || 'Nothing to change'); P.why = null; return; }
    if (!nx.remove && blockedAt(L, s0.m, s0.start, laneIdxOf(s0.m, s0.start), nx.m, nx.start, nx.len)) {
      refuse('Another note is in the way — nothing was changed'); return;
    }
    if (!nx.remove && nx.m === s0.m && nx.start === s0.start && nx.len === run[1]) { refuse(P.why || 'No change'); P.why = null; return; }
    const rows = L.part.pitch.rows;
    const pin = P.pins[s0.m + ':' + s0.start];
    const a = rows[String(s0.m)];
    if (a) { a.c = a.c.filter((r) => (r[0] | 0) !== s0.start); if (!a.c.length) delete rows[String(s0.m)]; }
    if (!nx.remove) {
      const b = rows[String(nx.m)] || (rows[String(nx.m)] = { c: [] });
      b.c.push(run[2] ? [nx.start, nx.len, run[2]] : [nx.start, nx.len]);
      if (nx.start !== s0.start) moveTiming(L, new Map([[s0.start, nx.start]]));
      if (Number.isFinite(pin)) { delete P.pins[s0.m + ':' + s0.start]; P.pins[nx.m + ':' + nx.start] = pin; }
      P.sel = { m: nx.m, start: nx.start };
      if (nx.m !== s0.m) hear(L, nx.m);
      P.say = nameOf(nx.m) + ' · ' + nx.len + ' step' + (nx.len === 1 ? '' : 's') + ' at step ' + (nx.start + 1);
    } else { P.sel = null; P.say = nameOf(s0.m) + ' removed'; }
    commit(L);
  }
  // ── AN EDIT NEVER DELETES ANOTHER NOTE (2026-10-18, user: "All steps step length
  // adjustment is buggy, it can lose steps and the edit menu closes for no reason") ──
  // Every write here used to CLEAR whatever its new span overlapped — so a note grown,
  // moved, re-pitched or duplicated onto a neighbour silently deleted it (and when that
  // was the selected note, the panel closed with nothing to show). Now: a length stops
  // at the next note in its own voice (`roomOf`), and any other edit whose target is
  // taken is REFUSED and says so (one undo step is not spent on it).
  function laneIdxOf(m, st) { return (P.lanes || []).findIndex((ln) => (ln || []).some((q) => q.m === m && q.s === st)); }
  function roomOf(L, m, st) {
    let end = cellsOf(L);
    ((P.lanes || [])[laneIdxOf(m, st)] || []).forEach((q) => { if (q.s > st && q.s < end) end = q.s; });
    const row = ((L.part.pitch || {}).rows || {})[String(m)];
    ((row && row.c) || []).forEach((r) => { const a = r[0] | 0; if (a > st && a < end) end = a; });
    return Math.max(1, end - st);
  }
  // another note (not the one at m0/s0) in the way of [st, st+len) — in its lane or its pitch's row
  function blockedAt(L, m0, s0, li, m, st, len) {
    const hit = (a, l) => a < st + len && st < a + l;
    if (((P.lanes || [])[li] || []).some((q) => !(q.m === m0 && q.s === s0) && hit(q.s, q.l))) return true;
    const row = ((L.part.pitch || {}).rows || {})[String(m)];
    return ((row && row.c) || []).some((r) => !((m | 0) === m0 && (r[0] | 0) === s0) && hit(r[0] | 0, Math.max(1, r[1] | 0)));
  }
  // a step's own Plays / Level / Ratchet are keyed by its START — they travel with the note
  function moveTiming(L, map) {
    const tm = L.part.timing; if (!tm || typeof tm !== 'object') return;
    ['odds', 'svel', 'srat'].forEach((key) => {
      const o = tm[key]; if (!o || typeof o !== 'object') return;
      const n2 = {};
      Object.keys(o).forEach((k) => { const to = map.has(k | 0) ? map.get(k | 0) : (k | 0); if (!(String(to) in n2) || map.has(k | 0)) n2[String(to)] = o[k]; });
      tm[key] = n2;
    });
  }
  // a refused edit: no undo step spent, and the reason said
  function refuse(msg) { if (P.hist.u.length) P.hist.u.pop(); P.say = msg; paint(); }
  // EVERY NOTE OF THE PATTERN, one ↶ Undo. The notes are read FIRST and the rows written
  // LAST, in one piece: working a change out can read the config (a scale step asks the
  // key), and that normalize replaces `rows` — the same order `editSel` keeps.
  function editAll(L, fn) {
    const s0 = P.sel;
    beginEdit(L);
    ensureRows(L);
    const cells = cellsOf(L), rw0 = (L.part.pitch && L.part.pitch.rows) || {}, runs0 = [];
    Object.keys(rw0).forEach((k) => ((rw0[k] && rw0[k].c) || []).forEach((r) => runs0.push({ m: k | 0, start: r[0] | 0, len: r[1] | 0, v: r[2] | 0 })));
    let selNx = null, refused = false;
    const out = [], moved = new Map();
    runs0.forEach((n) => {
      if (refused) return;
      const nx = fn({ m: n.m, start: n.start, len: n.len }, cells);
      if (!nx) { refused = true; return; }                 // one note cannot → none move (no half-applied edit)
      if (nx.remove) return;
      out.push({ m: nx.m, start: nx.start, len: nx.len, v: n.v });
      if (nx.start !== n.start) moved.set(n.start, nx.start);
      if (s0 && n.m === s0.m && n.start === s0.start) selNx = nx;
    });
    if (refused) { refuse(P.why || 'A note is at the edge — nothing was changed'); P.why = null; return; }
    // ONE ROW PER PITCH, NEVER LOSING A NOTE: sorted, an overlap SHORTENS the earlier note
    // to meet the later (the normalizer's own rule); only an exact same-start duplicate merges
    const byRow = {};
    out.forEach((nx) => { (byRow[String(nx.m)] = byRow[String(nx.m)] || []).push(nx); });
    const rows = {};
    Object.keys(byRow).forEach((k) => {
      const list = byRow[k].sort((x, y) => x.start - y.start), c = [];
      list.forEach((nx) => {
        const last = c[c.length - 1];
        if (last && last[0] === nx.start) { last[1] = Math.max(last[1], nx.len); return; }
        if (last && last[0] + last[1] > nx.start) last[1] = Math.max(1, nx.start - last[0]);
        c.push(nx.v ? [nx.start, nx.len, nx.v] : [nx.start, nx.len]);
      });
      rows[k] = { c };
    });
    if (moved.size) moveTiming(L, moved);
    L.part.pitch = Object.assign({}, L.part.pitch || {}, { kind: 'grid', rows });
    P.pins = {};
    if (selNx) { P.sel = { m: selNx.m, start: selNx.start }; if (selNx.m !== s0.m) hear(L, selNx.m); }
    P.say = 'All ' + out.length + ' step' + (out.length === 1 ? '' : 's') + ' changed';
    commit(L);
  }
  function gridBg(n, rh, cols, c0, spb, shade, ms, used) {   // (shade / ms: unused by lanes, kept for the row tint)
    let s = '';
    const wPct = (Number.isFinite(used) ? used / cols : 1) * 100;   // a short last row tints only its own steps
    for (let i = 0; i < n; i++) {
      const cls = shade ? (shade[i] === 'out' ? ' out' : ' in') : (ms && isBlack(ms[i]) ? ' blk' : (!ms && i % 2 ? ' alt' : ''));
      s += '<span class="pe-row' + cls + '" style="top:' + (i * rh) + 'px;height:' + rh + 'px;right:auto;width:' + wPct + '%"></span>';
    }
    for (let k = 1; k < (Number.isFinite(used) ? used : cols); k++) {
      const st = c0 + k;
      s += '<span class="pe-vl' + (st % spb === 0 ? ' bar' : (onBeat(st, spb) ? ' beat' : '')) + '" style="left:' + (k / cols * 100) + '%"></span>';
    }
    return s;
  }

  // ── where a pointer is, in steps and rows ───────────────────────────────────
  // the ROW under the pointer (by height, so a hold dragged down a row edge carries on),
  // else the one the gesture started in; a point past a short row's last step is nothing
  function cellAt(ev, g0) {
    const L = layer(); if (!L) return null;
    let g = null;
    const gs = [...P.root.querySelectorAll('.pe-grid')];
    for (let i = 0; i < gs.length; i++) { const r = gs[i].getBoundingClientRect(); if (ev.clientY >= r.top && ev.clientY < r.bottom) { g = gs[i]; break; } }
    if (!g) g = g0 || (ev.target && ev.target.closest && ev.target.closest('.pe-grid'));
    if (!g) return null;
    const r = g.getBoundingClientRect(), page = pageOf(L);
    const c0 = +g.getAttribute('data-c0') || 0, cols = +g.getAttribute('data-cols') || page;
    const rh = +g.getAttribute('data-rowh') || LANEH, nr = +g.getAttribute('data-rows') || 1;
    const k = Math.floor((ev.clientX - r.left) / Math.max(1, r.width) * page);
    if (k >= cols && !g0) return null;
    const col = clamp(k, 0, cols - 1) + c0;
    const ri = clamp(Math.floor((ev.clientY - r.top) / rh), 0, nr - 1);
    return { col, ri, g };
  }

  // ── THE LANES, worked out from the rows (nothing new is stored) ─────────────
  // Every run, earliest first and — at one step — HIGHEST first, into the first lane
  // it does not overlap: a chord's voices stack top-down, a line keeps its lane.
  // A NOTE STAYS IN THE LANE YOU PUT IT IN (`P.pins`, "midi:start" → lane, for the
  // session): placed or re-pitched notes are seated first, the rest fill in around them.
  function laneSplit(runs) {
    const all = [], pins = (P && P.pins) || {};
    Object.keys(runs).forEach((m) => (runs[m] || []).forEach((r) => all.push({ m: m | 0, s: r[0] | 0, l: Math.max(1, r[1] | 0), v: runVoice(r) })));
    all.sort((a, b) => a.s - b.s || b.m - a.m);
    const lanes = [], free = (li, n) => !(lanes[li] || []).some((q) => n.s < q.s + q.l && q.s < n.s + n.l);
    const rest = [];
    all.forEach((n) => {
      const pp = pins[n.m + ':' + n.s], pl = Number.isFinite(pp) ? pp : (n.v >= 0 ? n.v : null);
      if (Number.isFinite(pl) && free(pl, n)) { while (lanes.length <= pl) lanes.push([]); lanes[pl].push(n); } else rest.push(n);
    });
    rest.forEach((n) => {
      let li = lanes.findIndex((ln, i) => free(i, n));
      if (li < 0) { lanes.push([]); li = lanes.length - 1; }
      lanes[li].push(n);
    });
    lanes.forEach((ln) => ln.sort((a, b) => a.s - b.s));
    return lanes;
  }
  // a pitch step: by the key's scale when there is one, else a semitone
  function stepPitch(L, m, n) {
    let spc = null; try { spc = V2.scaleAt(P.E, P.E.getCfg(), 0, L); } catch (e) { spc = null; }
    let x = m;
    for (let i = 0; i < Math.abs(n); i++) {
      x += Math.sign(n);
      if (spc) { let g = 0; while (!spc[((x % 12) + 12) % 12] && g++ < 12) x += Math.sign(n); }
    }
    return clamp(x, 12, 115);
  }
  // what a new chip in lane `li` at step `col` plays: its lane's nearest note, else the
  // lane above's less a third, else the layer's register on the key's root
  function pitchFor(L, li, col) {
    const ln = (P.lanes || [])[li] || [];
    const prev = ln.filter((q) => q.s <= col).pop() || ln.find((q) => q.s > col);
    if (prev) return prev.m;
    const up = (P.lanes || [])[li - 1];
    if (up && up.length) { const q = up.filter((x) => x.s <= col).pop() || up[0]; return stepPitch(L, q.m, -2); }
    let root = 0; try { const ks = V2.keyScaleAt(P.E, P.E.getCfg(), 0); if (ks) root = ks.root | 0; } catch (e) {}
    return clamp(12 * ((((L.instrument && L.instrument.register) | 0) || 4) + 1) + root, 12, 115);
  }
  function moveRun(L, from, to, start) {
    const rows = L.part.pitch.rows, a = rows[String(from)];
    if (!a) return;
    const run = (a.c || []).find((r) => (r[0] | 0) === start); if (!run) return;
    a.c = a.c.filter((r) => r !== run); if (!a.c.length) delete rows[String(from)];
    const b = rows[String(to)] || (rows[String(to)] = { c: [] });
    b.c = b.c.filter((r) => !(start < r[0] + r[1] && r[0] < start + run[1]));      // the chip lands on its own step
    b.c.push(run[2] ? [start, run[1], run[2]] : [start, run[1]]);
  }
  // CLEAR ONE VOICE over a span — what a write to the target voice replaces. Read off
  // the lanes as DRAWN (`P.lanes`), so a run that never stored a voice is cleared from
  // the lane it shows in; by pitch and start, never by reference (the orphan trap).
  function clearVoice(L, li, a, z) {
    const rows = L.part.pitch.rows; if (!rows) return;
    ((P.lanes || [])[li] || []).forEach((q) => {
      if (!(q.s < z && a < q.s + q.l)) return;
      const row = rows[String(q.m)]; if (!row) return;
      row.c = (row.c || []).filter((r) => (r[0] | 0) !== q.s);
      if (!row.c.length) delete rows[String(q.m)];
      delete P.pins[q.m + ':' + q.s];
    });
  }
  // a LIGHT commit: saved and live, and NO phase re-anchor or voice cancel — a
  // playing loop must not stumble (the scheduler reads the rows on its next window,
  // which is where a note played a moment ago belongs: the next pass)
  function liteCommit() {
    try { if (typeof persistWorkspace === 'function') persistWorkspace(); } catch (e) {}
    try { P.E.getCfg(); } catch (e) {}
    paint();
  }

  // ── ✎ DRAW: tap = on/off · drag ↕ = pitch · drag → = hold (kit: paint) ───────
  let DR = null, DRG = null;
  function onDown(ev) {
    if (P && P.live && P.mode === 'compose') {
      const kb = ev.target.closest && ev.target.closest('.pe-key, .pe-pad');
      if (kb && liveDown(ev, kb)) return;
    }
    if (!P || !ev.target.closest('.pe-grid')) return;
    const L = layer(); if (!L) return;
    const at = cellAt(ev); if (!at) return;
    DRG = at.g;          // the row the gesture started in (a drag may leave it)
    if (P.mode === 'compose') { P.cur = at.col; P.say = 'cursor → step ' + (at.col % spbOf(L) + 1) + ' of bar ' + (Math.floor(at.col / spbOf(L)) + 1); paint(); return; }
    // ◎ EDIT (2026-10-06, user: "clicking steps should add/remove note events, there
    // should be a separate Edit mode to edit each step"): a tap SELECTS a sounding step
    // for the Step panel and changes nothing; a tap on an empty step lets go.
    if (P.mode === 'edit') {
      if (isKit(L)) {
        const on = !!((lanesOf(L)[at.ri] || [])[at.col]);
        P.sel = on && !(P.sel && P.sel.kit && P.sel.li === at.ri && P.sel.col === at.col) ? { kit: true, li: at.ri, col: at.col } : null;
      } else {
        const n = ((P.lanes || [])[at.ri] || []).find((q) => at.col >= q.s && at.col < q.s + q.l);
        if (n) P.pins[n.m + ':' + n.s] = at.ri;
        P.sel = n && !(P.sel && !P.sel.kit && P.sel.m === n.m && P.sel.start === n.s) ? { m: n.m, start: n.s } : null;
        P.selOct = null;                                  // the keyboard starts at THIS note's octave
      }
      P.say = P.sel ? '' : 'Tap a sounding step to edit it'; paint(); return;
    }
    beginEdit(L);
    if (isKit(L)) {
      const lanes = lanesOf(L), row = lanes[at.ri] || (lanes[at.ri] = []);
      if (row[at.col]) {                    // a lit step: a tap (or a drag) turns it off
        row[at.col] = 0;
        DR = { kit: true, ri: at.ri, val: 0, last: at.col, moved: false };
        P.say = (V2.LANE_NAMES || [])[at.ri] + ' off at step ' + (at.col + 1);
        paintLite();
      } else {
        row[at.col] = 1;
        DR = { kit: true, ri: at.ri, val: 1, last: at.col, moved: false };
        P.say = (V2.LANE_NAMES || [])[at.ri] + ' on at step ' + (at.col + 1);
        paintLite();
      }
    } else {
      const lanes0 = P.lanes || [];
      const n = (lanes0[at.ri] || []).find((q) => at.col >= q.s && at.col < q.s + q.l);
      // THE PITCH FIRST, THE ROWS AFTER (2026-10-17: a tap on an EMPTY pattern did
      // nothing). `pitchFor` reads the key through a getCfg, and that normalize DELETES
      // an empty `rows` object (one representation for a silent grid) — so rows made by
      // `ensureRows` before it were gone by the write, which threw. Same order `editSel`
      // and ♫ Chord keep.
      const mNew = n ? null : pitchFor(L, at.ri, at.col);
      ensureRows(L);
      // BY PITCH AND START, never by reference: every redraw reads the config, and the
      // normalizer REPLACES the rows (the orphan trap) — a held run object goes stale
      if (n) { DR = { kit: false, m: n.m, m0: n.m, start: n.s, existed: true, moved: false, axis: null, x0: ev.clientX, y0: ev.clientY }; P.pins[n.m + ':' + n.s] = at.ri; }
      else {
        const m = mNew, rows = L.part.pitch.rows, row = rows[String(m)] || (rows[String(m)] = { c: [] });
        row.c = row.c.filter((r) => !(at.col >= r[0] && at.col < r[0] + r[1]));
        row.c.push(vRun(at.col, 1, at.ri));
        P.voice = at.ri;
        DR = { kit: false, m, m0: m, start: at.col, existed: false, moved: false, axis: null, x0: ev.clientX, y0: ev.clientY };
        P.pins[m + ':' + at.col] = at.ri;
        hear(L, m);
      }
      P.say = nameOf(DR.m) + ' at step ' + (DR.start + 1) + (DR.existed ? ' — drag ↕ for pitch, → to hold, tap to remove' : '');
      paintLite();
    }
    // FOLLOWED ON THE DOCUMENT, never by capture: the redraw replaces the grid element
    // mid-gesture, and a detached target's moves and release go nowhere
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
  }
  function onMove(ev) {
    if (!DR || !P) return;
    const L = layer(); if (!L) return;
    if (DR.kit) {
      const at = cellAt(ev, DRG); if (!at || at.col === DR.last) return;
      const row = lanesOf(L)[DR.ri];
      const a = Math.min(DR.last, at.col), z = Math.max(DR.last, at.col);
      for (let k = a; k <= z; k++) row[k] = DR.val;
      DR.last = at.col; DR.moved = true; paintLite(); return;
    }
    const dx = ev.clientX - DR.x0, dy = ev.clientY - DR.y0;
    if (!DR.axis) { if (Math.hypot(dx, dy) < 9) return; DR.axis = Math.abs(dx) > Math.abs(dy) ? 'len' : 'pitch'; }
    if (DR.axis === 'pitch') {
      const want = stepPitch(L, DR.m0, Math.round(-dy / 18));
      if (want !== DR.m) { const pl = P.pins[DR.m + ':' + DR.start]; delete P.pins[DR.m + ':' + DR.start]; moveRun(L, DR.m, want, DR.start); if (Number.isFinite(pl)) P.pins[want + ':' + DR.start] = pl; DR.m = want; DR.moved = true; hear(L, want); P.say = nameOf(want) + ' at step ' + (DR.start + 1); paintLite(); }
      return;
    }
    const at = cellAt(ev, DRG); if (!at) return;
    const len = Math.max(1, at.col - DR.start + 1), run = runOf(L, DR.m, DR.start);
    if (run && len !== run[1]) { run[1] = len; DR.moved = true; P.say = nameOf(DR.m) + ' holds ' + len + ' step' + (len === 1 ? '' : 's'); paintLite(); }
  }
  function onUp() {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onUp);
    if (!DR || !P) return;
    const L = layer(); const d = DR; DR = null;
    if (!L) return;
    if (!d.kit && d.existed && !d.moved) {        // ✎ Draw: a tap on a sounding chip removes it
      const row = L.part.pitch.rows[String(d.m)];
      if (row) { row.c = row.c.filter((r) => (r[0] | 0) !== d.start); if (!row.c.length) delete L.part.pitch.rows[String(d.m)]; }
      P.say = nameOf(d.m) + ' removed';
    }
    commit(L);
  }
  // a redraw mid-gesture (the commit and its normalize wait for the release)
  function paintLite() { const sc = P.root.querySelector('.pe-body'); const t = sc ? sc.scrollTop : 0; paint(); const s2 = P.root.querySelector('.pe-body'); if (s2) s2.scrollTop = t; }

  // ── ⌨ COMPOSE ───────────────────────────────────────────────────────────────
  function advance(L, n) { const cells = cellsOf(L); P.cur = ((P.cur + n) % cells + cells) % cells; follow(L); }
  function follow() { P.followCur = true; }
  let chordAt = 0, chordCol = -1;
  function writeAtCursor(L, fn) {
    const now = Date.now(), together = now - chordAt < 90 && chordCol >= 0;
    const col = together ? chordCol : P.cur;
    beginEdit(L); fn(col);
    chordAt = now; chordCol = col;
    if (!together) advance(L, 1);
    commit(L);
  }

  // ── actions ─────────────────────────────────────────────────────────────────
  function onClick(ev) {
    const b = ev.target.closest && ev.target.closest('[data-pe]'); if (!b || !P) return;
    const a = b.getAttribute('data-pe'), L = layer(); if (!L) return;
    if (a === 'done') { close(); return; }
    if (a === 'time') { if (V2.openTime) V2.openTime(P.E, L, () => { if (P) paint(); }); return; }
    if (a === 'undo') { histStep(-1); return; }
    if (a === 'click') {
      const on = (typeof isMetronomeOn === 'function') && isMetronomeOn(), ci = (typeof getCountIn === 'function') && getCountIn();
      const r = b.getBoundingClientRect();
      setTimeout(() => { try { showCtxMenu(r.left, r.bottom + 4, [
        { label: (on ? '✓ ' : '\u2003 ') + '♩ Click track — in time while it plays', fn: () => { if (typeof setClickArmed === 'function') setClickArmed(!on); if (P) { P.say = !on ? '♩ Click on' : '♩ Click off'; paint(); } } },
        { label: (ci ? '✓ ' : '\u2003 ') + '1·2·3·4 Count-in — a bar of clicks before ▶ Play', fn: () => { if (typeof setCountIn === 'function') setCountIn(!ci); if (P) { P.say = !ci ? 'Count-in on — ▶ Play counts a bar first' : 'Count-in off'; paint(); } } },
      ]); } catch (e) {} }, 0);
      return;
    }
    if (a === 'redo') { histStep(1); return; }
    if (a === 'play') { try { V2.preview(P.E, L); } catch (e) {} return; }
    if (a === 'more') {
      const r = b.getBoundingClientRect(), pv = !!(V2.previewing && V2.previewing(L));
      setTimeout(() => { try { showCtxMenu(r.left, r.bottom + 4, [
        { label: '⏱ Length & speed…', fn: () => { const L2 = layer(); if (L2 && V2.openTime) V2.openTime(P.E, L2, () => { if (P) paint(); }); } },
        { label: pv ? '■ Stop the preview' : '▷ Preview this layer — one pass, alone', fn: () => { const L2 = layer(); if (!L2) return; try { if (pv && V2.previewKill) V2.previewKill(P.E, L2); else V2.preview(P.E, L2); } catch (e) {} } },
      ]); } catch (e) {} }, 0);
      return;
    }
    if (a === 'mode') { P.mode = b.getAttribute('data-k'); P.say = P.mode === 'compose' ? 'Keys write at the teal cursor — tap the grid to move it' : (P.mode === 'edit' ? 'Tap a step to edit it — its note, length and place' : ''); if (P.mode === 'compose') follow(L); paint(); return; }
    if (a === 'sx') { P.sel = null; P.selOct = null; paint(); return; }
    if (a === 'setoct') {
      const s0 = P.sel; if (!s0 || s0.kit) return;
      const cur = Number.isFinite(P.selOct) ? P.selOct : Math.floor(s0.m / 12) - 1;
      P.selOct = clamp(cur + (+b.getAttribute('data-d') | 0), 0, 8); paint(); return;
    }
    if (a === 'setnote') {
      const s0 = P.sel; if (!s0 || s0.kit) return;
      const oct = Number.isFinite(P.selOct) ? P.selOct : Math.floor(s0.m / 12) - 1;
      const m = clamp((oct + 1) * 12 + (+b.getAttribute('data-pc') | 0), 12, 115);
      if (m === s0.m) { hear(L, m); return; }
      editSel(L, (n) => ({ m, start: n.start, len: n.len }));
      return;
    }
    if (a === 'snote' || a === 'shalf') { const d = +b.getAttribute('data-d'); editSel(L, (n) => ({ m: a === 'snote' ? stepPitch(L, n.m, d) : clamp(n.m + d, 12, 115), start: n.start, len: n.len })); return; }
    if (a === 'slen') {
      const d = +b.getAttribute('data-d');
      // a length grows up to the NEXT note in its voice — never over it
      editSel(L, (n) => { const room = roomOf(L, n.m, n.start), len = clamp(n.len + d, 1, room);
        if (len === n.len) P.why = d > 0 ? 'It already reaches the next note' : 'It is one step long already';
        return { m: n.m, start: n.start, len }; });
      return;
    }
    if (a === 'smove') {
      const d = +b.getAttribute('data-d');
      editSel(L, (n, cells) => { const st = n.start + d;
        if (st < 0 || st + n.len > cells) { P.why = 'It is at the edge of the pattern'; return null; }
        return { m: n.m, start: st, len: n.len }; });
      return;
    }
    if (a === 'sdup') {
      const s0 = P.sel, run = runOf(L, s0.m, s0.start); if (!run) return;
      const at2 = s0.start + run[1]; if (at2 + run[1] > cellsOf(L)) { P.say = 'No room after it'; paint(); return; }
      if (blockedAt(L, -1, -1, laneIdxOf(s0.m, s0.start), s0.m, at2, run[1])) { P.say = 'The steps after it are taken — nothing was copied'; paint(); return; }
      beginEdit(L);
      ensureRows(L);
      const row = L.part.pitch.rows[String(s0.m)] || (L.part.pitch.rows[String(s0.m)] = { c: [] });
      row.c.push(run[2] ? [at2, run[1], run[2]] : [at2, run[1]]);
      const pl = P.pins[s0.m + ':' + s0.start]; if (Number.isFinite(pl)) P.pins[s0.m + ':' + at2] = pl;
      P.sel = { m: s0.m, start: at2 }; P.say = nameOf(s0.m) + ' copied to step ' + (at2 + 1); commit(L); return;
    }
    if (a === 'schord') {
      const s0 = P.sel; if (!s0 || s0.kit) return;
      const run = runOf(L, s0.m, s0.start); if (!run) return;
      const want = clamp(+b.getAttribute('data-v') || 1, 1, 4);
      // THE PITCHES FIRST, THE ROWS AFTER — a scale step reads the config, and that
      // normalize REPLACES `rows` (the same order `editSel` keeps)
      const tones = [s0.m];
      for (let v = 1; v < want; v++) tones.push(clamp(stepPitch(L, tones[v - 1], 2), 12, 115));
      beginEdit(L);
      ensureRows(L);
      const rows = L.part.pitch.rows;
      // the step's OTHER notes go; the chord is the selected note plus its stack
      Object.keys(rows).forEach((k) => {
        if ((k | 0) === s0.m) return;
        rows[k].c = (rows[k].c || []).filter((r) => (r[0] | 0) !== s0.start);
        if (!rows[k].c.length) delete rows[k];
      });
      const v0 = (() => { const ln = (P.lanes || []).findIndex((l2) => (l2 || []).some((q) => q.m === s0.m && q.s === s0.start)); return ln >= 0 ? ln : 0; })();
      tones.slice(1).forEach((m, i) => {
        const row = rows[String(m)] || (rows[String(m)] = { c: [] });
        row.c = row.c.filter((r) => !(s0.start < r[0] + r[1] && r[0] < s0.start + run[1]));
        row.c.push(vRun(s0.start, run[1], v0 + 1 + i));
      });
      P.say = want === 1 ? nameOf(s0.m) + ' alone' : tones.map(nameOf).join(' · ');
      hear(L, s0.m); commit(L); return;
    }
    if (a === 'sdel') {
      if (P.sel && P.sel.kit) { beginEdit(L); lanesOf(L)[P.sel.li][P.sel.col] = 0; P.say = (V2.LANE_NAMES || [])[P.sel.li] + ' removed'; P.sel = null; commit(L); return; }
      editSel(L, () => ({ remove: true }), { one: true }); return;
    }
    if (a === 'pscope') { P.allSteps = b.getAttribute('data-k') === 'all'; paint(); return; }
    if (a === 'kchance' || a === 'ktune') {
      const s0 = P.sel; if (!s0 || !s0.kit) return;
      beginEdit(L);
      const r = L.part.rhythm, k = s0.li + ':' + s0.col, fx0 = (r.cellFx || {})[k] || {};
      // the VALUE comes from the selected hit; Whole lane writes it to every hit in the lane
      const cv = a === 'kchance' ? +b.getAttribute('data-v') : clamp((fx0.t | 0) + (+b.getAttribute('data-d')), -24, 24);
      const row = lanesOf(L)[s0.li] || [];
      const cols = P.allSteps ? row.map((x, ci) => (x ? ci : -1)).filter((ci) => ci >= 0) : [s0.col];
      r.cellFx = Object.assign({}, r.cellFx || {});
      cols.forEach((ci) => {
        const kk = s0.li + ':' + ci, fx = Object.assign({}, r.cellFx[kk] || {});
        if (a === 'kchance') { if (cv >= 100) delete fx.c; else fx.c = cv; } else { if (cv) fx.t = cv; else delete fx.t; }
        if (Object.keys(fx).length) r.cellFx[kk] = fx; else delete r.cellFx[kk];
      });
      if (P.allSteps) P.say = 'Whole ' + ((V2.LANE_NAMES || [])[s0.li] || 'lane') + ' lane · ' + cols.length + ' hits';
      commit(L); return;
    }
    if (a === 'schance' || a === 'svel' || a === 'srat') {
      const s0 = P.sel; if (!s0 || s0.kit) return;
      beginEdit(L);
      const p = L.part, tm = (p.timing && typeof p.timing === 'object') ? p.timing : (p.timing = {});
      const key = a === 'schance' ? 'odds' : a, m = (tm[key] && typeof tm[key] === 'object') ? tm[key] : (tm[key] = {});
      const k0 = String(s0.start);
      const v = a === 'svel' ? clamp((Number.isFinite(m[k0]) ? m[k0] : 100) + (+b.getAttribute('data-d')), 0, 200) : +b.getAttribute('data-v');
      // ALL STEPS = every step a note starts on; the normalizer prunes the "no change" value
      const steps = P.allSteps ? onsetSteps(L) : [s0.start];
      steps.forEach((st) => { m[String(st)] = v; });
      if (P.allSteps) P.say = 'All ' + steps.length + ' steps';
      commit(L); return;
    }
    if (a === 'addlane') { P.want = Math.max(P.want | 0, (P.lanes || []).length) + 1; P.say = 'a new lane — tap a step in it'; paint(); return; }
    if (a === 'oct') { P.oct = clamp(P.oct + (+b.getAttribute('data-d')), 1, 7); paint(); return; }
    if (a === 'rest') { advance(L, 1); P.say = 'rest'; paint(); return; }
    if (a === 'back') { advance(L, -1); paint(); return; }
    if (a === 'nbar') { const spb = spbOf(L); P.cur = (Math.floor(P.cur / spb) + 1) * spb % cellsOf(L); follow(L); paint(); return; }
    if (a === 'clrall') {
      beginEdit(L);
      if (isKit(L)) { const r = L.part.rhythm || (L.part.rhythm = {}); r.lanes = []; delete r.cellFx; }
      else {
        // an EMPTY grid, not a rule: the pattern is drawn by hand from here
        L.part.pitch = Object.assign({}, L.part.pitch || {}, { kind: 'grid', rows: {} });
        L.part.rhythm = Object.assign({}, L.part.rhythm || {}, { kind: 'drawn', cells: [], straight: true });
        if (L.part.pitch.stepFx) delete L.part.pitch.stepFx;
      }
      // the per-step plays / level / ratchet went with the steps they belonged to
      if (L.part.timing) { delete L.part.timing.odds; delete L.part.timing.svel; delete L.part.timing.srat; }
      P.sel = null; P.pins = {};
      P.say = 'Cleared — ↶ Undo brings it back';
      commit(L); return;
    }
    if (a === 'clrstep') {
      beginEdit(L);
      if (isKit(L)) lanesOf(L).forEach((row) => { if (row) row[P.cur] = 0; });
      else if (rowsOf(L)) Object.keys(L.part.pitch.rows).forEach((k) => { const rw = L.part.pitch.rows[k]; rw.c = rw.c.filter((r) => r[0] !== P.cur); if (!rw.c.length) delete L.part.pitch.rows[k]; });
      P.say = 'step ' + (P.cur + 1) + ' cleared'; commit(L); return;
    }
    if (a === 'voice') {
      P.voice = clamp(+b.getAttribute('data-v') | 0, 0, 6);
      if (P.voice >= (P.lanes || []).length) P.want = Math.max(P.want | 0, P.voice + 1);   // a new voice gets its lane
      P.say = 'Writing to Voice ' + (P.voice + 1);
      paint(); return;
    }
    // ONE LINE OF EVIDENCE PER ▶ (2026-10-20). Three fixes for "it plays something other
    // than the grid, a bar late" were each measured correct on a fresh layer and each came
    // back "not fixed" — with no record of what the user's own ▶ had scheduled. This writes
    // it: 3 s after the press, what reached `playNote` (step:midi against the layer's own
    // anchor) beside the rows' own onsets, with the clocks, to the flight log
    // (`_bloopsLog`, harvestable from the phone) and the console. Diagnostic only.
    const diagPlay = (L) => {
      try {
        const E = P.E, id = L.id | 0, key = 'v2:' + id, press = Tone.now(), orig = window.playNote;
        if (typeof orig !== 'function') return;
        const got = [];
        window.playNote = function (f, params, dur, at) {
          try { if (got.length < 64) got.push({ m: Math.round(69 + 12 * Math.log2(f / 440)), at: +at, k: window._ambEmitKey, t: params && params.type }); } catch (e) {}
          return orig.apply(this, arguments);
        };
        setTimeout(() => {
          try { if (window.playNote !== orig) window.playNote = orig; } catch (e) {}
          try {
            const cfg = E.getCfg(), L2 = (cfg.layers || []).find((x) => x && (x.id | 0) === id) || L;
            const ps = E._v2Phase && E._v2Phase[key], anchor = ps && ps.startAt;
            const cells = cellsOf(L2), cyc = V2.cycleSec(L2, cfg), stepS = cyc / cells;
            const rel = (t) => (Number.isFinite(t) ? +(t - press).toFixed(3) : null);
            const stepOf = (at) => (Number.isFinite(anchor) ? +((at - anchor) / stepS).toFixed(2) : null);
            const rows = rowsOf(L2) || {}, want = [];
            Object.keys(rows).forEach((m) => ((rows[m] && rows[m].c) || []).forEach((r) => want.push([r[0] | 0, m | 0])));
            want.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
            const lanes = isKit(L2) ? lanesOf(L2).map((row) => (row || []).map((v, i) => (v ? i : -1)).filter((i) => i >= 0).slice(0, 8)) : null;
            const mine = got.filter((n) => !n.k || n.k === key);
            let st = null; try { st = _masterBloomState(); } catch (e) {}
            const line = '[pe-play] build=' + (window.__BLOOPS_BUILD || 'web') + ' at=' + location.pathname +
              ' layer=' + id + ' partFor=' + L2.partFor + ' curPart=' + E._curPart + ' playIdx=' + E._playIdx + ' activeIdx=' + (st && st.activeIdx) +
              ' cells=' + cells + ' cyc=' + (+cyc).toFixed(3) + ' bars=' + L2.part.bars + ' kind=' + ((L2.part.pitch || {}).kind) + '/' + ((L2.part.rhythm || {}).kind) +
              ' cold=' + E._coldStart + ' countIn=' + ((typeof getCountIn === 'function') && getCountIn()) + ' loop=' + E._partLoop + ' lock=' + !!E._passLock +
              ' press→anchor=' + rel(anchor) + ' press→start=' + rel(E._playStartAt) + ' press→firstHeard=' + rel(E._firstHeardAt) + ' timer=' + !!E.timer +
              ' rows=' + JSON.stringify(want.slice(0, 12)) + (lanes ? ' lanes=' + JSON.stringify(lanes) : '') +
              ' heard=' + JSON.stringify(mine.slice(0, 12).map((n) => [stepOf(n.at), n.m, rel(n.at), n.t])) + ' other=' + (got.length - mine.length);
            if (typeof window._bloopsLog === 'function') window._bloopsLog(line); else console.log(line);
          } catch (e) { try { console.log('[pe-play] failed ' + (e && e.message)); } catch (x) {} }
        }, 3000);
      } catch (e) {}
    };
    const xport = (want) => {                           // start / stop the transport; the face flips NOW
      if (want === playingNow()) return;
      if (want) { try { const Ld = layer(); if (Ld) diagPlay(Ld); } catch (e) {} }
      // PLAY STARTS AT THE PART BEING EDITED (2026-10-19, user: "what plays back does not
      // match what's written; nothing plays for 2 bars, then something … not what I wrote").
      // ▶ starts the arrangement at its CURRENT part, which need not be the part this editor
      // shows — so it opened on another part's record (silence, then other content). The
      // part strip's own door makes this layer's part current first.
      if (want) { try { const L2 = layer(); if (L2 && Number.isFinite(L2.partFor) && (L2.partFor | 0) !== (P.E._curPart | 0) && typeof _ambCurPartPick === 'function') _ambCurPartPick(P.E, null, L2.partFor | 0); } catch (e) {} }
      P.xportWant = want; P.xportAt = Date.now();
      // INSTANT: the editor is warm (opening it woke the context and loaded the samples), so
      // ▶ skips the cold-press warm-up and its lead — the music starts on the press
      if (typeof _ambPlayPress === 'function') { try { _ambPlayPress(P.E, { instant: true }); } catch (e) {} }
      else { const pb = document.getElementById('mix-bloom-play-btn'); if (pb) pb.click(); }
    };
    if (a === 'live') {
      if (!P.rec) P.rec = { undoPass: null, lastDown: null };
      if (P.live && xportShows()) { P.live = false; xport(false); P.say = 'Stopped'; }        // ■ Stop: both
      else {
        P.live = true;
        if (!playingNow()) xport(true);
        P.say = '● Recording — play along; each note sounds from the next pass';
      }
      paint(); return;
    }
    if (a === 'xport') {
      const was = playingNow();
      if (was) P.live = false;                          // ■ stops the music, and any recording with it
      xport(!was);
      paint(); return;
    }
    if (a === 'ploop') {
      const pl = loopPartOf(L); if (!pl) return;
      const on = Number.isFinite(P.E._partLoop) && (P.E._partLoop | 0) === pl.pi;
      P.E._partLoop = on ? null : pl.pi; P.E._passLock = null;
      try { if (typeof window._ambCurPartRefresh === 'function') window._ambCurPartRefresh(P.E); } catch (e) {}
      P.say = on ? '↻ Loop off — the arrangement runs on' : '↻ Looping ' + pl.nm;
      paint(); return;
    }
    if ((a === 'key' || a === 'pad') && P.liveTook) { P.liveTook = false; return; }
    if (a === 'key') {
      const m = clamp((P.oct + 1) * 12 + (+b.getAttribute('data-pc')), 0, 127);
      hear(L, m);
      const together = Date.now() - chordAt < 90 && chordCol >= 0;
      const li = together ? clamp((P.chordV | 0) + 1, 0, 6) : (P.voice | 0);
      P.chordV = li;
      writeAtCursor(L, (col) => {
        ensureRows(L);
        clearVoice(L, li, col, col + 1);
        const rows = L.part.pitch.rows, row = rows[String(m)] || (rows[String(m)] = { c: [] });
        row.c = row.c.filter((r) => !(col >= r[0] && col < r[0] + r[1]));
        row.c.push(vRun(col, 1, li));
        P.say = nameOf(m) + ' → Voice ' + (li + 1) + ' at step ' + (col + 1);
      });
      return;
    }
    if (a === 'pad') {
      const li = +b.getAttribute('data-li');
      writeAtCursor(L, (col) => { const row = lanesOf(L)[li] || (lanesOf(L)[li] = []); row[col] = 1; P.say = (V2.LANE_NAMES || [])[li] + ' at step ' + (col + 1); });
    }
  }
  function onChange(ev) {
    const el = ev.target; if (!el || !P || el.getAttribute('data-pe') !== 'grid') return;
    const L = layer(); if (!L) return;
    beginEdit(L);
    const v = el.value | 0;
    if (v === 16) delete L.part.grid; else L.part.grid = v;     // the card's own rule (`.v2-gridpick`)
    commit(L);
  }

  const css = `
  .pe-ov{position:fixed;inset:0;z-index:10340;background:#0b0b18;display:flex !important}
  .pe{display:flex;flex-direction:column;width:100%;height:100%;color:#e6e3f5;font-family:'Segoe UI',system-ui,sans-serif;padding:env(safe-area-inset-top,0) env(safe-area-inset-right,0) env(safe-area-inset-bottom,0) env(safe-area-inset-left,0);box-sizing:border-box}
  .pe button{font:inherit;cursor:pointer}
  .pe-head{flex:none;display:flex;align-items:center;gap:8px;padding:8px 10px;background:#14142a;border-bottom:1px solid #2d2d4a}
  .pe-done{height:40px;padding:0 16px;border:0;border-radius:10px;background:#8b5cf6;color:#fff;font-weight:700}
  .pe-title{flex:1;min-width:0;display:flex;flex-direction:column;text-align:left;align-items:flex-start}.pe-title b{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pe-title small{font:700 11.5px 'Segoe UI',sans-serif;color:#7ef0dc}
  .pe-ib{width:40px;height:38px;border-radius:10px;border:1px solid #2d2d3f;background:#11111f;color:#c9c4ee;font-size:16px;padding:0;flex:none}
  .pe-ib:disabled,.pe-ib.pe-dim{opacity:.35}
  .pe-play{border-color:#2f8f80;background:#0f2a28;color:#cffaf3}
  .pe-clrall{margin-left:auto;min-height:38px;padding:0 14px;border-radius:10px;border:1px solid #6b2a2a;background:transparent;color:#ff9c9c;font:700 13px 'Segoe UI',sans-serif;white-space:nowrap}
  .pe-setkeys{margin:2px 0 8px}
  .pe-key.pe-keyon{box-shadow:0 0 0 2px #5eead4;background:#0f2a28;color:#cffaf3}
  .pe-click{font-size:18px}.pe-click sup{font-size:10px;margin-left:1px;color:#7ef0dc}.pe-click.on{border-color:#2f8f80;background:#0f2a28;color:#7ef0dc}
  .pe-tools{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 10px}
  .pe-seg{display:inline-flex;border:1px solid #2d2d3f;border-radius:18px;overflow:hidden;background:#11111f}
  .pe-seg button{height:36px;padding:0 12px;border:0;background:transparent;color:#a9a6c7;font-weight:700;font-size:13px}
  .pe-seg button.on{background:#17463f;color:#e6fffa}
  .pe-tools .pe-seg button[data-pe="mode"].on{background:color-mix(in srgb,var(--mc) 26%,#11111f);color:#fff;box-shadow:inset 0 -3px 0 var(--mc)}
  .pe-chip{height:36px;padding:0 12px;border-radius:18px;border:1px solid #2d2d3f;background:#11111f;color:#a9a6c7;font-weight:700;font-size:12.5px}
  .pe-chip.on{border-color:#2f8f80;background:#0f2a28;color:#cffaf3}
  .pe-gridsel{display:inline-flex;align-items:center;gap:4px;color:#8d8ab0;font-size:13px}
  .pe-gridsel select{height:36px;border-radius:10px;border:1px solid #2d2d3f;background:#0b0b18;color:#e6e3f5;font:inherit;font-size:13px;padding:0 6px}
  .pe-comp{flex:none;display:flex;flex-direction:column;gap:6px;padding:0 10px 8px}
  .pe-keys{display:flex;gap:6px}.pe-krows{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}.pe-krow{display:flex;gap:4px}
  .pe-key{flex:1 1 0;min-width:0;height:40px;border:0;border-radius:7px;background:#e8e4f2;color:#2a2350;font-weight:800;font-size:12.5px;padding:0;touch-action:manipulation}
  .pe-key.blk{background:#26243a;color:#e9e3ff}
  .pe-oct{flex:0 0 40px;display:flex;flex-direction:column;align-items:center;gap:2px}.pe-oct span{font:800 12px 'Segoe UI',sans-serif;color:#c9c4ee}.pe-oct .pe-ib{height:32px}
  .pe-pads{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}
  .pe-pad{height:42px;border:0;border-radius:9px;color:rgba(0,0,0,.66);font-weight:800;font-size:12px;padding:0 4px;touch-action:manipulation;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .pe-crow{display:flex;gap:6px}.pe-cb{flex:1 1 0;min-width:0;height:36px;overflow:hidden;text-overflow:ellipsis;border-radius:10px;border:1px solid #2d2d3f;background:#11111f;color:#c9c4ee;font-weight:700;font-size:12.5px;padding:0 4px;white-space:nowrap}
  .pe-del{color:#ff9c9c}
  .pe-ruler{flex:none;display:flex;height:30px;background:#141428;border-bottom:1px solid #2d2d4a}
  .pe-gut{flex:0 0 52px}.pe-gut.kit{flex-basis:92px}
  .pe-rcols{flex:1;min-width:0;display:flex;position:relative}
  .pe-rc{position:relative;box-sizing:border-box;overflow:visible;white-space:nowrap}
  .pe-rc.bar{border-left:1px solid rgba(200,190,240,.75)}
  .pe-rc.beat::before{content:'';position:absolute;left:0;bottom:0;height:7px;border-left:1px solid rgba(200,190,240,.4)}
  .pe-rc b{position:absolute;left:4px;top:6px;font-size:13px;color:#ece8f8}.pe-rc i{position:absolute;left:3px;top:9px;font:600 9.5px 'Segoe UI',sans-serif;color:#8d8ab0;font-style:normal}
  .pe-curtri{position:absolute;bottom:0;width:0;height:0;margin-left:-7px;border-left:7px solid transparent;border-right:7px solid transparent;border-top:9px solid #7ef0dc}
  .pe-body{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:2px;padding:4px 0 10px;overscroll-behavior:contain}
  .pe-blk{display:flex;flex-direction:column;flex:none}
  .pe-seghd{display:flex;align-items:baseline;gap:8px;padding:8px 10px 3px}.pe-seghd b{font:800 14px 'Segoe UI',sans-serif;color:#c9a0ff}.pe-seghd span{font:600 11px 'Segoe UI',sans-serif;color:#8d8ab0}
  .pe-seghd.pe-segcont{padding-top:2px}
  .pe-segrow{display:flex}
  .pe-gutcol.v{flex-basis:30px;background:#14142a;border-right:1px solid #2d2d4a}.pe-gutcol.v .pe-lane{padding:0 4px;justify-content:center;font-size:11px;color:#a9a6c7}.pe-gutcol.v .pe-lane i{display:none}
  .pe-gutcol{flex:0 0 52px;display:flex;flex-direction:column;background:#f4f2f8;align-self:flex-start}
  .pe-gutcol.kit{flex-basis:92px;background:#14142a;border-right:1px solid #2d2d4a}
  .pe-pk{position:relative;flex:none;box-sizing:border-box;border-bottom:1px solid rgba(20,20,35,.12)}
  .pe-pk em{position:absolute;left:5px;top:50%;transform:translateY(-50%);font:700 11.5px 'Segoe UI',sans-serif;color:#2a2350;font-style:normal;z-index:1}
  .pe-pk.blk::before{content:'';position:absolute;left:0;top:1px;bottom:1px;width:62%;background:#17161f}
  .pe-pk.blk em{color:#e9e3ff;font-size:10px;left:3px}
  .pe-pk.out::after{content:'';position:absolute;inset:0;background:rgba(40,38,60,.38)}
  .pe-lane{display:flex;align-items:center;gap:6px;padding:0 8px;box-sizing:border-box;font:700 12px 'Segoe UI',sans-serif;color:#ece8f8;white-space:nowrap;overflow:hidden;border-bottom:1px solid #1d1d33}
  .pe-lane i{flex:none;width:9px;height:9px;border-radius:5px}
  .pe-grid{position:relative;flex:1;min-width:0;touch-action:none;align-self:flex-start;-webkit-user-select:none;user-select:none}
  .pe-row{position:absolute;left:0;right:0;background:#12121f;border-bottom:1px solid #1d1d33;box-sizing:border-box;pointer-events:none}
  .pe-row.alt,.pe-row.blk{background:#0e0e1a}.pe-row.in{background:#17152b}.pe-row.out{background:#0a0a12}
  .pe-vl{position:absolute;top:0;bottom:0;width:1px;background:rgba(159,122,234,.07);pointer-events:none}
  .pe-vl.beat{background:rgba(159,122,234,.18)}.pe-vl.bar{background:rgba(159,122,234,.5)}
  .pe-st{position:absolute;border-radius:7px;box-sizing:border-box;pointer-events:none;display:flex;align-items:center;justify-content:center;padding:0 3px;font:800 15px 'Segoe UI',sans-serif;color:#0b0b18;white-space:nowrap;overflow:hidden;text-overflow:clip}
  .pe-st0{border:1px solid #2a2a44;background:#141426}
  .pe-st1{box-shadow:inset 0 0 0 1px rgba(255,255,255,.22)}
  .pe-st1.cs{border-top-right-radius:0;border-bottom-right-radius:0;justify-content:flex-start;padding-left:8px}
  .pe-st1.cm{border-radius:0}.pe-st1.ce{border-top-left-radius:0;border-bottom-left-radius:0}
  .pe-st1.ook{box-shadow:none;outline:2px dashed rgba(255,255,255,.9);outline-offset:-4px}
  .pe-gutcol.v .pe-vlane{width:100%;border:0;border-bottom:1px solid #1d1d33;border-left:4px solid var(--vc);background:transparent;color:var(--vc);font:800 12px 'Segoe UI',sans-serif;padding:0;cursor:pointer}
  .pe-gutcol.v .pe-vlane.pe-target{background:color-mix(in srgb,var(--vc) 22%,#14142a);color:#fff}
  .pe-tgtrow{position:absolute;left:0;pointer-events:none;background:color-mix(in srgb,var(--mc,var(--vc)) 8%,transparent);box-shadow:inset 0 2px 0 color-mix(in srgb,var(--mc,var(--vc)) 70%,transparent),inset 0 -2px 0 color-mix(in srgb,var(--mc,var(--vc)) 70%,transparent),inset -2px 0 0 color-mix(in srgb,var(--mc,var(--vc)) 70%,transparent);border-radius:0 6px 6px 0}
  .pe-vrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:8px;min-width:0}
  .pe-vlab{font:700 12px 'Segoe UI',sans-serif;color:#8d8ab0}
  .pe-vchip{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 12px;border-radius:18px;border:1px solid #2d2d4a;background:#11111f;color:#c9c4ee;font:700 12.5px 'Segoe UI',sans-serif}
  .pe-vchip i{width:10px;height:10px;border-radius:5px;background:var(--vc)}
  .pe-vchip.on{border-color:var(--vc);background:color-mix(in srgb,var(--vc) 22%,#11111f);color:#fff;box-shadow:0 0 0 1px var(--vc)}
  .pe-vchip.pe-vnew{border-style:dashed;color:#a9a6c7}
  .pe[data-part] .pe-seghd b{color:var(--pt)}
  .pe[data-part] .pe-segrow{box-shadow:inset 3px 0 0 var(--pt)}
  .pe-st.pe-now.pe-st0{background:rgba(94,234,212,.16)}
  .pe-live{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
  .pe-live .pe-cb{flex:0 0 auto;min-width:88px}
  .pe-livebtn.on{background:#3a1220;border-color:#f43f5e;color:#fecdd3}
  .pe-xport.on{background:#0f2a28;border-color:#2f8f80;color:#cffaf3}
  .pe-loopchk{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 10px;border:1px solid #2d2d4a;border-radius:10px;font-size:13px;color:#d6d2ee;min-width:0}
  .pe-loopchk span{overflow-wrap:anywhere;min-width:0}
  .pe-loopchk input{width:18px;height:18px;accent-color:#2dd4bf;margin:0}
  .pe-livest{font:800 12px 'Segoe UI',sans-serif;color:#8d8ab0;min-width:0;overflow-wrap:anywhere}
  .pe-livest.rec{color:#fb7185}
  .pe-st1.pe-now{box-shadow:inset 0 0 0 2px #5eead4;filter:brightness(1.22)}
  .pe-ov[data-sounds="off"] .pe-st1{filter:grayscale(.85) brightness(.7)}
  .pe-st1.pe-sel{outline:3px solid #fff;outline-offset:-1px;z-index:2}
  .pe-st1.pe-chance{opacity:.5;background-image:repeating-linear-gradient(135deg,rgba(0,0,0,.25) 0 4px,transparent 4px 8px)}
  .pe-step{flex:none;display:flex;flex-direction:column;gap:6px;padding:8px 10px;background:#17172b;border-top:1px solid #3a3a5c}
  .pe-sthead{display:flex;align-items:center;gap:8px}.pe-sthead b{font-size:15px}.pe-sthead span{flex:1;min-width:0;font:600 12px 'Segoe UI',sans-serif;color:#a9a6c7}
  .pe-strow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.pe-strow>span{width:52px;flex:none;font:600 12px 'Segoe UI',sans-serif;color:#a9a6c7}
  .pe-strow i{font:600 11px 'Segoe UI',sans-serif;color:#8d8ab0;font-style:normal}
  .pe-sb{min-width:40px;height:36px;padding:0 10px;border-radius:10px;border:1px solid #2d2d3f;background:#11111f;color:#c9c4ee;font-weight:700;font-size:13px}
  .pe-sb.on{border-color:#a78bfa;background:#2a2150;color:#fff}.pe-sx{min-width:36px;padding:0}
  .pe-num{min-width:64px;text-align:center;font-size:13px}
  .v2-patthumb{position:relative;display:flex;flex-direction:column;gap:3px;width:100%;margin:4px 0 0;padding:6px 6px 30px;border:1px solid #26264a;border-radius:10px;background:#0f0f1d;cursor:pointer;text-align:left;box-sizing:border-box}
  .v2-patthumb .pt-seg{display:flex;flex-direction:column;gap:3px}
  .v2-patthumb .pt-nm{font:700 10.5px 'Segoe UI',sans-serif;color:#c9a0ff;padding-left:1px}
  .v2-patthumb .pt-lane{display:grid;column-gap:2px;height:20px}
  .v2-patthumb .pt-c{min-width:0;border-radius:3px;background:#1a1a30;border:1px solid #26264a;box-sizing:border-box;overflow:visible;white-space:nowrap;position:relative;font:800 9.5px 'Segoe UI',sans-serif;color:#0b0b18;line-height:18px;padding-left:2px}
  .v2-patthumb .pt-c.bar{box-shadow:-2px 0 0 #4a4a6e}
  .v2-patthumb .pt-c.on{background:#5b93e0;border-color:#5b93e0;z-index:1}
  .v2-patthumb .pt-c.on{background:var(--vc,#5b93e0);border-color:var(--vc,#5b93e0)}
  .v2-patthumb .pt-c.pt-now{box-shadow:inset 0 0 0 2px #5eead4;background:rgba(94,234,212,.22)}
  .v2-patthumb .pt-c.on.pt-now{background:var(--vc,#5b93e0);filter:brightness(1.3)}
  .v2-patthumb .pt-c.cs{border-top-right-radius:0;border-bottom-right-radius:0;margin-right:-2px}
  .v2-patthumb .pt-c.cm{border-radius:0;margin-left:-2px;margin-right:-2px}.v2-patthumb .pt-c.ce{border-top-left-radius:0;border-bottom-left-radius:0;margin-left:-2px}
  .v2-patthumb em{position:absolute;right:6px;bottom:5px;padding:2px 8px;border-radius:8px;border:1px solid #2f8f80;background:rgba(15,42,40,.92);color:#cffaf3;font:700 11px 'Segoe UI',sans-serif;font-style:normal}
  .pe-addlane{display:block;width:84px;margin:6px 4px;height:34px;border-radius:9px;border:1px dashed #3a3a5c;background:transparent;color:#a9a6c7;font-weight:700;font-size:12px}
  .pe-hit{position:absolute;border-radius:5px;box-sizing:border-box;pointer-events:none;box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
  .pe-hit i{position:absolute;top:6px;bottom:6px;width:1px;background:rgba(255,255,255,.3)}
  .pe-cursor{position:absolute;top:0;bottom:0;background:rgba(126,240,220,.10);border-left:2px solid #7ef0dc;box-sizing:border-box;pointer-events:none}
  .pe-foot{flex:none;display:flex;align-items:center;gap:8px;padding:8px 10px;background:#14142a;border-top:1px solid #2d2d4a}
  .pe-where{flex:1;min-width:0;text-align:center;font:600 12.5px 'Segoe UI',sans-serif;color:#a9a6c7;overflow-wrap:anywhere}.pe-where b{color:#cffaf3}
  `;

  const injectCss = () => { if (!document.getElementById('pe-css')) { const st = document.createElement('style'); st.id = 'pe-css'; st.textContent = css; document.head.appendChild(st); } };
  // ▭ THE CARD'S PICTURE OF A PITCHED PATTERN (2026-10-06, user: the card showed a row per
  // note and the editor collapsed them into lanes — "inconsistent"). The SAME lanes, the
  // whole part, read-only; a tap opens the editor (it carries `.v2-patedit`, the door).
  function thumbHtml(L) {
    injectCss();
    const E = (typeof _masterEng !== 'undefined') ? _masterEng : null; if (!E) return '';
    const cells = cellsOf(L), spb = spbOf(L), nb = barsOf(L);
    let lanes = [];
    try { lanes = laneSplit(pitchedRuns(L, E)); } catch (e) { lanes = []; }
    const cardW = Math.min(472, Math.max(240, window.innerWidth - 48));
    // A STEP GRID, not floating notes (2026-10-06, user: "it still should be a pattern
    // grid"), and ONE ROW PER CHANGE — or per bar when there are no changes (user: "each
    // Lane should have 1 row per change … or per bar if no changes"). Each row is that
    // stretch's steps for every lane, under its chord name; a hold crossing a row edge
    // continues on the next. Rows share one cell size, so a step lines up down the page.
    let segs = null;
    try { const cm = V2.changeSpans ? V2.changeSpans(E, L) : null; if (cm && cm.length > 1) segs = cm.map((c) => ({ a: Math.round(c.f0 * cells), z: Math.round(c.f1 * cells), nm: c.nm })); } catch (e) { segs = null; }
    if (segs) segs = segs.filter((g) => g.z > g.a);
    if (!segs || !segs.length) segs = Array.from({ length: nb }, (_, i) => ({ a: i * spb, z: Math.min(cells, (i + 1) * spb), nm: 'Bar ' + (i + 1) }));
    const wide = Math.max(...segs.map((g) => g.z - g.a));
    const cellW = cardW / wide;
    const rowsN = Math.max(1, lanes.length);
    let h = '<button type="button" class="v2-patedit v2-patthumb" aria-label="Open the pattern editor">';
    segs.forEach((g, gi) => {
      h += '<span class="pt-seg"><span class="pt-nm">' + esc(g.nm || ('Change ' + (gi + 1))) + '</span>';
      for (let li = 0; li < rowsN; li++) {
        const ln = lanes[li] || [];
        h += '<span class="pt-lane" style="grid-template-columns:repeat(' + wide + ',minmax(0,1fr))">';
        for (let k = g.a; k < g.z; k++) {
          const n = ln.find((q) => k >= q.s && k < q.s + q.l);
          let cls = 'pt-c';
          if (n) {
            const first = k === n.s || k === g.a, last = k === n.s + n.l - 1 || k === g.z - 1;
            cls += ' on' + ((first && last) ? '' : first ? ' cs' : last ? ' ce' : ' cm');
          }
          if (k > g.a && k % spb === 0) cls += ' bar';
          const lab = (n && (k === n.s || k === g.a) && cellW * Math.min(n.s + n.l, g.z) - cellW * k >= 22) ? nameOf(n.m) : '';
          h += '<span class="' + cls + '" data-st="' + k + '"' + (n ? ' style="--vc:' + vCol(li) + '"' : '') + '>' + lab + '</span>';
        }
        h += '</span>';
      }
      h += '</span>';
    });
    h += '<em>⤢ Edit</em></button>';
    return h;
  }
  V2.patternThumbHtml = thumbHtml;
  function open(E, L) {
    if (!E || !L || V2.formOf(L) !== 'steps') return false;
    if (P) close();
    injectCss();
    const root = document.createElement('div');
    // `.sm-overlay` IS LOAD-BEARING: each view hides every <body> child not on its allow-list
    root.className = 'sm-overlay pe-ov';
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Pattern editor');
    document.body.appendChild(root);
    P = { E, id: L.id, root, mode: 'draw', cur: 0, oct: clamp(((L.instrument && L.instrument.register) | 0) || 4, 1, 7), hist: { u: [], r: [] }, say: '', want: 0, pins: {}, sel: null };
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('pointerdown', onDown);
    // WARM IT NOW, so ▶ has nothing to wait for: opening is a gesture, so the context may
    // resume, and every sample the area plays starts loading while you write
    try { if (typeof _ambPrewarm === 'function') _ambPrewarm(E); } catch (e) {}
    paint();
    playheadLoop();
    return true;
  }
  // ▶ STEPS LIGHT AS THEY PLAY (restored 2026-10-15 — the card's step grid lit its
  // column and the move here dropped it). The card's own rule, through
  // `V2.stepNow`: nothing lit while stopped, before the first note, or with no phase
  // anchor; the whole COLUMN lights, every lane, because the column is what sounds.
  // Touches the DOM only when the step changes.
  function playheadLoop() {
    const tick = () => {
      if (!P) return;
      let i = null, heard = false;
      try {
        const cfg = P.E._cfg || P.E.getCfg();
        const L = ((cfg && cfg.layers) || []).find((x) => x && x.id === P.id);
        // NOTHING LIT WHILE ANOTHER PART SOUNDS (2026-10-20, from the recording: the
        // transport was in a 2-bar part whose record on this layer is empty, and the
        // column swept this part's 64-cell grid at double speed over silence). The
        // grid on screen is THIS part's; a column only means something when it sounds.
        // …and a SILENCED layer has no playhead either: only content actually heard
        if (L && L.on && V2.cyclePosNow) {
          const at = V2.cyclePosNow(P.E, L, 0.016);
          // the part on screen must be the part sounding, for EVERY layer: a layer
          // with one content everywhere still shows the held part's grid
          let ok = at && (!(at.pi >= 0) || !Number.isFinite(L.partFor) || at.pi === (L.partFor | 0));
          if (ok && V2.shownPart && V2.soundingPart) {
            const sh = V2.shownPart(L, P.E, cfg), hp = V2.soundingPart(P.E, cfg);
            if (sh >= 0 && hp >= 0 && sh !== hp) ok = false;
          }
          if (ok) {
            heard = true;
            const st = cellsOf(L); i = Math.min(st - 1, Math.floor(at.f * st));
          }
        }

      } catch (e) { i = null; }
      // the transport changed (here or anywhere): the ▶/■ follows it
      const pn = playingNow();
      // THE GRID SAYS WHETHER IT IS SOUNDING (as the card's drawing does): "on"
      // while what you are editing is heard, "off" while play runs elsewhere
      { const snd = !pn ? '' : (heard ? 'on' : 'off');
        if ((P.root.getAttribute('data-sounds') || '') !== snd) {
          if (snd) P.root.setAttribute('data-sounds', snd); else P.root.removeAttribute('data-sounds');
        } }
      if (P.xportWant != null && (pn === P.xportWant || Date.now() - (P.xportAt || 0) > 4000)) { P.xportWant = null; P._lastPlay = pn; paint(); }
      else if (P.xportWant == null && pn !== P._lastPlay) { P._lastPlay = pn; if (!pn) P.live = false; paint(); }
      if (i !== P._ph) {
        P._ph = i;
        P.root.querySelectorAll('.pe-st.pe-now').forEach((c) => c.classList.remove('pe-now'));
        if (i != null) P.root.querySelectorAll('.pe-st[data-st="' + i + '"]').forEach((c) => c.classList.add('pe-now'));
      }
      P._raf = requestAnimationFrame(tick);
    };
    P._raf = requestAnimationFrame(tick);
  }
  function close() {
    if (!P) return;
    const E = P.E;
    try { V2.previewKill && V2.previewKill(E, { id: P.id }); } catch (e) {}
    try { if (P._raf) cancelAnimationFrame(P._raf); } catch (e) {}
    try { P.root.remove(); } catch (e) {}
    P = null;
    try { V2.render(E); } catch (e) {}
  }
  if (!window.__pePatDoor) {
    window.__pePatDoor = true;
    document.addEventListener('bloopsClickChanged', () => { if (P) paint(); });
    document.addEventListener('click', (ev) => {
      const b = ev.target && ev.target.closest && ev.target.closest('.v2-patedit'); if (!b) return;
      const card = b.closest('.v2-layer[data-v2id]'); if (!card) return;
      const E = (typeof _masterEng !== 'undefined') ? _masterEng : null; if (!E) return;
      const id = card.getAttribute('data-v2id') | 0;
      const L = (E.getCfg().layers || []).find((x) => x && (x.id | 0) === id);
      if (L) { ev.preventDefault(); ev.stopPropagation(); open(E, L); }
    }, true);
    document.addEventListener('keydown', (e2) => {
      if (!P) return;
      if (e2.key === 'Escape') { close(); return; }
      const tg = e2.target, typing = tg && /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName || '');
      if (!typing && (e2.metaKey || e2.ctrlKey) && /^[zZyY]$/.test(e2.key)) { e2.preventDefault(); histStep((e2.key === 'y' || e2.key === 'Y' || e2.shiftKey) ? 1 : -1); }
    });
    window.addEventListener('resize', () => { if (P) paint(); });
  }
  V2.openPatternEditor = open;
  V2._patternEditorState = () => P;     // for probes: the open editor's state
})();
