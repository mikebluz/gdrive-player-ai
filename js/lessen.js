// LESSEN — Generate · Play · Save, with a bank of saved pieces (lessen.html).
//
// A piece is ONE Bloom area config. Generate builds it the way a person would in
// Bloops: a key, a tempo, a generated progression (`_ambGenerateProg`), then v2
// layers made with the Generate sheet's own builders (`V2.make*`). Play hands it
// to `_masterEng`. Save stores the normalized config, seed included, so a saved
// piece replays as it was.
//
// Everything here reaches the engine through its published globals; nothing in
// js/bloops is changed for this page.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const BANK_KEY = 'lessen.bank.v1';
  const PREFS_KEY = 'lessen.prefs.v1';
  const DRIVE_SCOPE = [   // the same three as Bloops, so one token covers every page
    'https://www.googleapis.com/auth/drive.file',
    'https://www.googleapis.com/auth/drive.readonly',
    'https://www.googleapis.com/auth/documents.readonly',
  ].join(' ');

  const rand = (a, b) => a + Math.random() * (b - a);
  const irand = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const shuffle = (a) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const esc = (x) => String(x == null ? '' : x).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const fmtTime = (s) => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  let E = null, _v2 = null;   // _masterEng and window._v2, bound at boot
  const DEV_ROLES = ['melody', 'line', 'arp'];   // the lines: Develop, Repetition, the section-only part
  // the comp feels a style draws from (see CHORDS ▸ THE COMP)
  const COMP_PICK = { jazzpiano: ['charleston', 'anticip', 'push', 'halves'], jazzcombo: ['charleston', 'anticip', 'push'],
    band: ['whole', 'halves', 'charleston', 'push', 'halves'], lineup: ['halves', 'charleston', 'push', 'quarters'],
    mood: ['whole', 'halves', 'push', 'anticip'], ambient: ['whole'], backup: ['whole', 'halves'] };
  let laneSel = 0;   // the drum lane the beat editor's Sound / New pattern act on
  const KIT_LANES = ['Kick', 'Snare', 'Hat', 'Clap', 'Open hat', 'Tom', 'Crash', 'Perc'];   // a drum layer's lanes, in v1's order
  let repOut = {};
  let polyOut = {};   // the Polyrhythm finishLayers gave a layer (→ meta.poly)   // the Repetition finishLayers gave each new line (→ meta.rep)
  let dlgMode = 'save';   // the name dialog: ＋ Save (autosave off), ✎ Rename, or ⤓ Save a layer
  // the LAYER BANK (see LAYER BANK below)
  // Config ▸ Sound ▸ Layers (see LINE-UP): `lessen.lineup` {on, n, slots: ['kit:tr808' | 's:piano' | '' (Any)]}
  const LU_MAX = 6;
  let luOpt = { on: false, n: 4, slots: [] };
  try { Object.assign(luOpt, JSON.parse(localStorage.getItem('lessen.lineup') || '{}')); } catch (e) {}
  const LBANK_KEY = 'lessen.layers.v1';
  let lbank = [];
  try { const a = JSON.parse(localStorage.getItem(LBANK_KEY) || '[]'); if (Array.isArray(a)) lbank = a; } catch (e) {}
  const NOTE = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

  // ── WHAT A LAYER IS MADE OF ───────────────────────────────────────────────
  // Each style is a Generate-sheet material door plus an instrument pool drawn
  // from the factory patches (20-sound-design), so every press sounds different.
  const STYLE = {
    beat:     { name: 'Beat',     rev: [4, 10], make: (E, L) => _v2.makeBeat(E, L) },
    bass:     { name: 'Bass', rev: [2, 6],     pool: ['f-undertow', 'f-deep', 'f-velvet', 'f-drift', '@analog'], an: { b: [0.3, 0.5], k: [2.0, 3.2], env: [5, 300, 80, 250] }, make: (E, L) => _v2.makeSimple(E, L, 'bass') },
    chords:   { name: 'Chords', rev: [16, 28],   register: 4, pool: ['f-velvet', 'f-neonfog', 'f-emberchoir', 'f-swell', 'f-lagoonvhs', 'f-sunsetgrid', 'f-dialtone', 'f-super', '@analog'], an: { b: [0.45, 0.65], k: [1.0, 2.0], env: [30, 600, 75, 900] }, make: (E, L) => _v2.makeMixed(E, L) },
    melody:   { name: 'Melody', rev: [13, 24],   register: 5, pool: ['f-mallfountain', 'f-lantern', 'f-coldstar', 'f-fmbright', 'f-hollowreed', 'f-brassghost', 'f-chromedolphin', 'f-vibra'], make: (E, L) => _v2.makeMelody(E, L) },
    line:     { name: 'Line', rev: [13, 24],     register: 5, pool: ['f-lantern', 'f-hollowreed', 'f-escalator', 'f-coldstar', 'f-mallfountain', '@analog'], an: { b: [0.5, 0.75], k: [1.8, 2.8], env: [8, 400, 70, 400] }, make: (E, L) => _v2.makeLine(E, L) },
    arp:      { name: 'Arp', rev: [16, 28],      register: 5, pool: ['f-ring', 'f-tideglass', 'f-mallfountain', 'f-fmbright', 'f-coldstar', 'f-marbleatrium'], make: (E, L) => _v2.makeArp(E, L) },
    pulse:    { name: 'Pulse', rev: [5, 12],    register: 4, pool: ['f-trem', 'f-escalator', 'f-palmstatic', 'f-rustorbit', '@analog'], an: { b: [0.4, 0.6], k: [2.2, 3.4], env: [3, 200, 50, 200] }, level: 55, make: (E, L) => _v2.makeSimple(E, L, 'one') },
    ambience: { name: 'Ambience', rev: [26, 40], pool: ['f-glasscath', 'f-mothwing', 'f-marbleatrium', 'f-wiregarden', 'f-tideglass'], level: 45, make: (E, L) => _v2.makeSimple(E, L, 'scatter') },
    piano:    { name: 'Piano', rev: [14, 24],    register: 4, pool: ['s:piano'], make: (E, L) => _v2.makeMixed(E, L) },
    drone:    { name: 'Drone', rev: [20, 32],    register: 3, pool: ['f-meadow', 'f-neonfog', 'f-emberchoir', 'f-glasscath'], level: 50, make: (E, L) => _v2.makeSustain(E, L, true) },
    // ◐ LOOP (2026-12-31): a recording played whole — Bloom's Sample layer. Chosen in
    // addLayer (a bpm loop locks to the tempo, a free one runs at its own length); the
    // engine needs no builder, so `make` is a no-op.
    loop:     { name: 'Loop', rev: [8, 18], level: 62, make: () => {} },
  };

  // ── GENRES (user, 2026-12-27: "backbeat, rock, country, hip hop, folk rock, indie pop,
  // chillwave, bollywood, IDM, etc") — ONE ROW PER STYLE, read by Generate where a style
  // matters: `planPiece` (tempo, scale, chord length, roles: `core` + `nx` of `extra`), the
  // palette of the same key (instruments + kits), `drums` (lane → candidate 16-step hits;
  // lanes Kick Snare Hat Clap Open-hat Tom Crash Perc, written as the Beat's grid),
  // `bass` (bass figures), `comp` (chord hits), `progs` (numerals — any key; `maj` / `min`
  // by the scale), `swing`, `poly` (an arp/pulse across the bar), `tape`, `pump`,
  // `shimmer`, `char` (master character), `rp` (Repetition ▸ Overall, ×5).
  const E8 = [0, 2, 4, 6, 8, 10, 12, 14], Q4 = [0, 4, 8, 12], OFF = [2, 6, 10, 14], S16 = [...Array(16).keys()];
  const GENRES = {
    backbeat: { name: 'Backbeat', bpm: [88, 118], scales: ['major', 'mixolydian', 'minor'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['melody', 'line', 'pulse'], nx: [1, 1],
      drums: { 0: [[0, 8], [0, 6, 8], [0, 8, 10], [0, 7, 8]], 1: [[4, 12]], 2: [E8] }, bass: ['roots', 'eighths', 'push'], comp: ['halves', 'quarters', 'push'],
      progs: { maj: ['I IV V IV', 'I vi IV V', 'I V vi IV', 'I IV I V'], min: ['i iv v iv', 'i bVII bVI bVII'] }, char: 'warm', rp: [8, 11] },
    rock: { name: 'Rock', bpm: [100, 144], scales: ['major', 'mixolydian', 'minor'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['melody', 'line'], nx: [1, 1],
      drums: { 0: [[0, 8], [0, 8, 10], [0, 6, 8], [0, 3, 8]], 1: [[4, 12], [4, 12, 15]], 2: [E8, Q4] }, bass: ['eighths', 'eighths', 'roots'], comp: ['quarters', 'halves', 'push'],
      progs: { maj: ['I bVII IV I', 'I IV V IV', 'I V vi IV', 'IV I V vi', 'I bIII IV I'], min: ['i bVI bVII i', 'i bVII bVI bVII', 'i iv bVI bVII'] }, char: 'warm', rp: [8, 11] },
    country: { name: 'Country', bpm: [96, 132], scales: ['major', 'major', 'mixolydian'], bpc: [2], core: ['beat', 'bass', 'chords'], extra: ['melody', 'line', 'arp'], nx: [1, 2],
      drums: { 0: [[0, 8]], 1: [[4, 12]], 2: [E8], 7: [[], OFF] }, bass: ['halves', 'halves', 'roots', 'chordtones'], comp: ['quarters', 'halves'],
      progs: { maj: ['I IV V I', 'I I IV I V IV I V', 'I V IV I', 'I IV I V'] }, char: 'warm', rp: [6, 9] },
    hiphop: { name: 'Hip hop', bpm: [80, 96], scales: ['minor', 'dorian', 'minor'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['pulse', 'melody'], nx: [1, 1],
      drums: { 0: [[0, 7, 10], [0, 3, 10], [0, 7, 8, 10], [0, 10]], 1: [[4, 12]], 2: [E8, S16], 4: [[], [14]] }, swing: [56, 62], bass: ['push', 'tresillo', 'roots'], comp: ['charleston', 'push', 'halves'],
      progs: { min: ['i7 iv7', 'i7 bVImaj7 bVII7 i7', 'i7 v7 bVImaj7 iv7', 'i7 i7 iv7 bVII7'], maj: ['ii7 V7 Imaj7 vi7', 'IVmaj7 iii7 ii7 Imaj7'] }, tape: true, pump: 'subtle', char: 'lofi', rp: [5, 8] },
    folkrock: { name: 'Folk rock', bpm: [92, 128], scales: ['major', 'mixolydian'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['melody', 'arp'], nx: [1, 2],
      drums: { 0: [[0, 8], [0, 6, 8]], 1: [[4, 12]], 2: [E8, Q4], 7: [[4, 12], OFF] }, bass: ['roots', 'halves', 'eighths'], comp: ['quarters', 'halves', 'push'],
      progs: { maj: ['I V vi IV', 'I IV I V', 'vi IV I V', 'I bVII IV I', 'I iii IV V'] }, char: 'warm', rp: [7, 10] },
    indiepop: { name: 'Indie pop', bpm: [100, 130], scales: ['major', 'lydian', 'mixolydian'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['melody', 'arp', 'pulse'], nx: [1, 2],
      drums: { 0: [Q4, [0, 8], [0, 6, 8]], 1: [[4, 12]], 2: [E8, S16], 4: [[], OFF] }, bass: ['eighths', 'roots', 'push'], comp: ['quarters', 'push', 'halves'],
      progs: { maj: ['I V vi IV', 'IV I V vi', 'I iii IV IV', 'vi IV I V', 'IVmaj7 V iii vi'] }, char: 'clean', rp: [8, 11] },
    chillwave: { name: 'Chillwave', bpm: [78, 104], scales: ['major', 'lydian', 'dorian'], bpc: [2], core: ['beat', 'bass', 'chords'], extra: ['ambience', 'arp', 'melody'], nx: [1, 2],
      drums: { 0: [Q4, [0, 8]], 3: [[4, 12]], 2: [OFF, E8] }, bass: ['roots', 'halves', 'whole'], comp: ['whole', 'halves'],
      progs: { maj: ['Imaj7 IVmaj7', 'IVmaj7 iii7 vi7 Imaj7', 'Imaj7 vi7 IVmaj7 V', 'IVmaj7 V7 iii7 vi7'], min: ['i7 IV7', 'i7 bVImaj7 bIIImaj7 bVII'] },
      tape: true, pump: 'pump', shimmer: [20, 45], char: 'lofi', rp: [5, 8] },
    bollywood: { name: 'Bollywood', bpm: [84, 120], scales: ['harmonic minor', 'phrygian', 'major', 'minor'], bpc: [1, 2], core: ['beat', 'bass', 'chords', 'melody'], extra: ['drone', 'arp'], nx: [0, 1],
      drums: { 0: [[0, 6, 10], [0, 6, 8, 14]], 1: [[4, 12], [8]], 2: [[2, 3, 8, 11, 14], E8], 7: [[1, 9], [5, 13]] }, bass: ['tresillo', 'roots', 'halves'], comp: ['halves', 'push'],
      progs: { min: ['i bVII bVI V', 'i iv V i', 'i bVI bVII i', 'i iv bVII bIII'], maj: ['I IV V I', 'I bVII IV I'] }, char: 'warm', rp: [8, 12] },
    idm: { name: 'IDM', bpm: [110, 160], scales: ['minor', 'phrygian', 'dorian', 'lydian'], bpc: [1, 2], core: ['beat', 'bass'], extra: ['arp', 'pulse', 'chords', 'ambience'], nx: [2, 2],
      drums: { 0: [[0, 3, 10, 11], [0, 5, 9, 14], [0, 7, 9], [0, 2, 8, 13]], 1: [[4, 13], [4, 11, 12], [6, 12, 15]], 2: [[0, 1, 2, 4, 6, 7, 9, 10, 12, 14, 15], [0, 3, 4, 6, 8, 11, 12, 14], S16], 5: [[13, 14, 15], []], 7: [[3, 7, 11, 15], [1, 6, 9, 14]] },
      bass: ['push', 'tresillo', 'eighths'], comp: ['push', 'charleston'], progs: { min: ['i bVI', 'i bII', 'i bVII bVI bVII', 'i iv bVI bII'], maj: ['Imaj7 II', 'I bVII'] },
      poly: 0.5, pump: 'subtle', char: 'glue', rp: [13, 18] },
    funk: { name: 'Funk', bpm: [96, 116], scales: ['dorian', 'mixolydian', 'minor'], bpc: [2], core: ['beat', 'bass', 'pulse'], extra: ['chords', 'melody'], nx: [1, 1],
      drums: { 0: [[0, 3, 10], [0, 6, 10], [0, 3, 8, 11]], 1: [[4, 12], [4, 7, 12], [4, 12, 15]], 2: [S16, E8], 4: [[14], [6, 14]] }, swing: [50, 54], bass: ['push', 'tresillo', 'eighths'], comp: ['push', 'charleston', 'skank'],
      progs: { min: ['i7 IV7', 'i7 iv7', 'i7 i7 IV7 IV7'], maj: ['I7 IV7', 'I7', 'ii7 V7'] }, char: 'warm', rp: [6, 9] },
    reggae: { name: 'Reggae', bpm: [68, 90], scales: ['major', 'minor', 'dorian'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['melody', 'pulse'], nx: [0, 1],
      drums: { 0: [[8]], 1: [[8]], 2: [E8], 7: [[2, 10], []] }, swing: [54, 60], bass: ['push', 'tresillo', 'halves'], comp: ['skank'],
      progs: { maj: ['I IV', 'I V vi IV', 'I IV V IV'], min: ['i iv', 'i bVII', 'i iv v iv'] }, tape: true, char: 'warm', rp: [5, 8] },
    bossanova: { name: 'Bossa nova', bpm: [120, 144], scales: ['major', 'dorian'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['melody'], nx: [1, 1],
      drums: { 0: [[0, 6, 8, 14]], 7: [[0, 3, 6, 10, 13], [3, 6, 10, 13]], 2: [E8] }, bass: ['tresillo', 'halves'], comp: ['charleston', 'push'],
      progs: { maj: ['Imaj7 II7 ii7 V7', 'ii7 V7 Imaj7 vi7', 'Imaj7 vi7 ii7 V7', 'Imaj7 IVmaj7 iii7 vi7'], min: ['iiø7 V7 i7 i7', 'i7 iv7 bVII7 bIIImaj7'] }, char: 'warm', rp: [8, 11] },
    synthwave: { name: 'Synthwave', bpm: [84, 118], scales: ['minor', 'dorian', 'major'], bpc: [1, 2], core: ['beat', 'bass', 'arp'], extra: ['chords', 'melody'], nx: [1, 2],
      drums: { 0: [[0, 8], Q4], 1: [[4, 12]], 2: [E8, S16], 5: [[], [13, 14, 15]] }, bass: ['eighths', 'eighths', 'push'], comp: ['halves', 'whole', 'push'],
      progs: { min: ['i bVI bIII bVII', 'i bVI bVII i', 'i iv bVI bVII'], maj: ['vi IV I V', 'I V vi IV'] }, pump: 'subtle', shimmer: [0, 25], char: 'glue', rp: [7, 10] },
    house: { name: 'House', bpm: [118, 126], scales: ['minor', 'dorian', 'major'], bpc: [1, 2], core: ['beat', 'bass', 'chords'], extra: ['pulse', 'melody', 'arp'], nx: [1, 1],
      drums: { 0: [Q4], 3: [[4, 12]], 2: [S16, E8], 4: [OFF] }, bass: ['push', 'eighths', 'tresillo'], comp: ['skank', 'push', 'charleston'],
      progs: { min: ['i7 iv7', 'i bVI bVII i', 'i7 bVII7 bVImaj7 bVII7'], maj: ['vi IV I V', 'ii7 V7 Imaj7 vi7'] }, pump: 'pump', char: 'glue', rp: [6, 9] },
  };
  const isGenre = (m) => !!GENRES[m];
  function genreMinor(scale) { return /minor|dorian|phrygian|aeolian/.test(String(scale || '')); }
  // the Beat's grid: one candidate per lane
  function genreDrums(G) {
    const rows = KIT_LANES.map(() => new Array(16).fill(0));
    Object.keys(G.drums || {}).forEach((li) => { pick(G.drums[li]).forEach((i) => { if (rows[li]) rows[li][i] = 1; }); });
    return rows;
  }
  function genreProg(G, plan, want, others) {
    const k = keyOf(E.getCfg()), minor = genreMinor(plan.scale);
    let list = (minor ? G.progs.min : G.progs.maj) || G.progs.maj || G.progs.min || [];
    const fits = list.filter((x) => !(want > 0) || x.split(' ').length === want);
    if (fits.length) list = fits;
    for (let t = 0; t < 6; t++) {
      const c = writtenChords(parseChanges(pick(list)), k);
      if (!(others || []).some((o) => romanOf(o) === romanOf(c))) return c;
    }
    return writtenChords(parseChanges(pick(list)), k);
  }
  // ── PALETTES — which instruments a piece is drawn from ───────────────────
  // An ensemble per palette, so a piece hangs together (not a sitar, a tuba and
  // an 808). Items: `s:<id>` a sampled instrument (Bloops' library), `f-…` a
  // factory patch, `@analog` the new-engine voice. A role a palette leaves out
  // falls back to the style's own synth pool. Electronic = those synth pools.
  const PALETTES = {
    jazz: { name: 'Jazz', kits: ['gretsch', 'drumkit'], pools: {
      bass: ['s:bassacoustic'], chords: ['s:piano', 's:piano', 's:rhodes', 's:guitjazz'],
      melody: ['s:saxtenor', 's:saxalto', 's:trumpetmute', 's:vibraphone', 's:flute'], line: ['s:saxtenor', 's:vibraphone', 's:guitjazz', 's:trumpetmute'] } },
    jazzpiano: { name: 'Piano', kits: [], pools: { piano: ['s:piano'], bass: ['s:piano'], chords: ['s:piano'], melody: ['s:piano'], line: ['s:piano'] } },
    acoustic: { name: 'Acoustic', kits: ['gretsch', 'drumkit'], pools: {
      bass: ['s:bassacoustic', 's:bassefinger', 's:bassfret'], chords: ['s:piano', 's:rhodes', 's:guitnylon', 's:guitsteel', 's:strens1'],
      melody: ['s:flute', 's:saxalto', 's:clarinet', 's:violin', 's:guitjazz'], line: ['s:flute', 's:clarinet', 's:violin', 's:guitjazz'],
      arp: ['s:piano', 's:harp', 's:guitnylon', 's:marimba'], pulse: ['s:guitmute', 's:piano', 's:marimba'],
      ambience: ['s:strens2', 's:padwarm', 's:harp'], drone: ['s:strens1', 's:padwarm', 's:choir'] } },
    lofi: { name: 'Lo-fi', kits: ['drumkit', 'dbx', 'house'], pools: {
      bass: ['s:bassefinger', 's:bassfret', 's:basssynth1'], chords: ['s:rhodes', 's:flepiano', 's:epiano2', 's:pianoeg'],
      melody: ['s:vibraphone', 's:flvibes', 's:guitclean', 's:saxtenor', 's:trumpetmute'], line: ['s:vibraphone', 's:guitclean', 's:saxtenor'],
      arp: ['s:rhodes', 's:flvibes', 's:celesta', 's:kalimba'], pulse: ['s:guitmute', 's:rhodes'],
      ambience: ['s:padwarm', 's:flwarmpad', 's:padhalo'], drone: ['s:padwarm', 's:flwarmpad'] } },
    orchestral: { name: 'Orchestral', kits: ['taiko', 'gretsch'], pools: {
      bass: ['s:contrabass', 's:cello', 's:tuba'], chords: ['s:strens1', 's:strens2', 's:brasssec', 's:choir', 's:harp'],
      melody: ['s:violin', 's:flute', 's:oboe', 's:frenchhorn', 's:clarinet', 's:cello'], line: ['s:violin', 's:flute', 's:oboe', 's:frenchhorn'],
      arp: ['s:harp', 's:celesta', 's:pizzstr', 's:glockenspiel'], pulse: ['s:pizzstr', 's:marimba'],
      ambience: ['s:voiceoohs', 's:padbowed', 's:tremolostr', 's:choir'], drone: ['s:strens1', 's:choir', 's:padbowed'] } },
    electronic: { name: 'Electronic', kits: ['tr808', 'house', 'peri', 'hardcore', 'dr55', 'sid', 'synth'], pools: {
      bass: ['s:basssynth1', 's:basssynth2'], chords: ['s:synstr1', 's:padpoly'], line: ['s:leadsaw'] }, mix: true },
    world: { name: 'World', kits: ['tabla', 'taiko'], pools: {
      bass: ['s:bassacoustic', 's:bassfret'], chords: ['s:koto', 's:guitnylon', 's:harp'],
      melody: ['s:panflute', 's:shakuhachi', 's:flute', 's:fiddle', 's:shanai', 's:ocarina'], line: ['s:panflute', 's:shakuhachi', 's:fiddle'],
      arp: ['s:kalimba', 's:koto', 's:dulcimer', 's:steeldrums'], pulse: ['s:kalimba', 's:marimba'],
      ambience: ['s:padnew', 's:kalimba', 's:panflute'], drone: ['s:sitar', 's:harmonium', 's:padnew'] } },

    // ── the GENRES' own palettes (same keys as GENRES) ──
    backbeat: { name: 'Backbeat', kits: ['drumkit', 'gretsch', 'drumtraks'], pools: { bass: ['s:bassefinger', 's:bassfret', 's:bassepick'], chords: ['s:piano', 's:rhodes', 's:organdrawbar', 's:guitclean'],
      melody: ['s:guitclean', 's:organdrawbar', 's:saxtenor', 's:trumpet'], line: ['s:guitclean', 's:saxalto'], pulse: ['s:guitmute', 's:clavinet'] } },
    rock: { name: 'Rock', kits: ['drumkit', 'gretsch'], pools: { bass: ['s:bassepick', 's:bassfret'], chords: ['s:guitdist', 's:guitod', 's:guitclean'],
      melody: ['s:guitod', 's:guitdist', 's:leadsaw'], line: ['s:guitod', 's:guitclean'], pulse: ['s:guitmute'] } },
    country: { name: 'Country', kits: ['gretsch', 'drumkit'], pools: { bass: ['s:bassacoustic', 's:bassfret'], chords: ['s:guitsteel', 's:guitnylon', 's:piano', 's:honkytonk'],
      melody: ['s:fiddle', 's:banjo', 's:harmonica', 's:guitsteel'], line: ['s:fiddle', 's:banjo'], arp: ['s:banjo', 's:guitsteel'], pulse: ['s:banjo', 's:guitsteel'] } },
    hiphop: { name: 'Hip hop', kits: ['tr808', 'drumtraks', 'dbx'], pools: { bass: ['s:basssynth1', 's:bassefinger', 's:basssynth2'], chords: ['s:rhodes', 's:epiano2', 's:piano', 's:strens1'],
      melody: ['s:flute', 's:vibraphone', 's:rhodes', 's:leadchiff'], pulse: ['s:rhodes', 's:guitclean'] } },
    folkrock: { name: 'Folk rock', kits: ['drumkit', 'gretsch'], pools: { bass: ['s:bassfret', 's:bassefinger'], chords: ['s:guitsteel', 's:guitnylon', 's:piano', 's:organdrawbar'],
      melody: ['s:harmonica', 's:fiddle', 's:guitsteel', 's:flute'], arp: ['s:guitsteel', 's:guitnylon', 's:banjo', 's:dulcimer'] } },
    indiepop: { name: 'Indie pop', kits: ['drumtraks', 'drumkit', 'sequential'], pools: { bass: ['s:bassepick', 's:basssynth1', 's:bassfret'], chords: ['s:guitclean', 's:epiano2', 's:padpoly', 's:synstr1'],
      melody: ['s:glockenspiel', 's:guitclean', 's:leadchiff', 's:flvibes'], arp: ['s:glockenspiel', 's:celesta', 's:guitclean'], pulse: ['s:guitmute', 's:synstr1'] } },
    chillwave: { name: 'Chillwave', kits: ['house', 'sequential', 'dbx'], pools: { bass: ['s:basssynth1', 's:basssynth2', 's:bassefinger'], chords: ['s:padwarm', 's:synstr1', 's:epiano2', 's:flwarmpad'],
      melody: ['s:leadchiff', 's:leadcal', 's:flvibes', 's:guitclean'], arp: ['s:flkalimba', 's:flvibes', 's:celesta'], ambience: ['s:padhalo', 's:flhalopad', 's:padsweep'] } },
    bollywood: { name: 'Bollywood', kits: ['tabla'], pools: { bass: ['s:bassfret', 's:bassacoustic'], chords: ['s:strens1', 's:harmonium', 's:strens2', 's:harp'],
      melody: ['s:sitar', 's:shanai', 's:flute', 's:violin'], line: ['s:sitar', 's:flute'], drone: ['s:harmonium', 's:sitar', 's:strens1'], arp: ['s:sitar', 's:harp', 's:dulcimer'] } },
    idm: { name: 'IDM', kits: ['sid', 'hardcore', 'peri', 'dr55', 'synth'], pools: { bass: ['s:basssynth2', 's:leadbass', 's:basssynth1'], chords: ['s:padmetal', 's:padsweep', 's:synstr2', 's:fxcrystal'],
      arp: ['s:leadchiff', 's:fxcrystal', 's:musicbox', 's:celesta'], pulse: ['s:leadsquare', 's:leadchiff'], ambience: ['s:fxatmos', 's:fxechoes', 's:padmetal'], melody: ['s:leadcal', 's:leadsquare'] } },
    funk: { name: 'Funk', kits: ['drumkit', 'gretsch', 'drumtraks'], pools: { bass: ['s:bassslap1', 's:bassefinger', 's:bassslap2'], chords: ['s:clavinet', 's:organdrawbar', 's:rhodes', 's:brasssec'],
      pulse: ['s:guitmute', 's:clavinet', 's:guitclean'], melody: ['s:brasssec', 's:trumpet', 's:saxtenor', 's:saxalto'], line: ['s:saxtenor', 's:trumpet'] } },
    reggae: { name: 'Reggae', kits: ['drumkit', 'gretsch', 'drumtraks'], pools: { bass: ['s:bassefinger', 's:bassfret'], chords: ['s:organrock', 's:organdrawbar', 's:guitclean', 's:piano'],
      melody: ['s:harmonica', 's:trumpet', 's:saxtenor', 's:flute'], pulse: ['s:guitmute'] } },
    bossanova: { name: 'Bossa nova', kits: ['gretsch', 'drumkit'], pools: { bass: ['s:bassacoustic', 's:bassfret'], chords: ['s:guitnylon', 's:guitnylon', 's:piano', 's:rhodes'],
      melody: ['s:flute', 's:saxtenor', 's:vibraphone'] } },
    synthwave: { name: 'Synthwave', kits: ['drumtraks', 'sequential', 'dbx', 'tr808'], pools: { bass: ['s:basssynth1', 's:basssynth2', 's:leadbass'], chords: ['s:synstr1', 's:padpoly', 's:synstr2', 's:brasssyn1'],
      arp: ['s:leadsquare', 's:leadchiff', 's:synstr2'], melody: ['s:leadsaw', 's:leadcal', 's:brasssyn1'], pulse: ['s:leadsquare'] } },
    house: { name: 'House', kits: ['house', 'tr808'], pools: { bass: ['s:basssynth1', 's:basssynth2'], chords: ['s:piano', 's:organdrawbar', 's:synstr1', 's:rhodes'],
      pulse: ['s:piano', 's:organperc'], melody: ['s:leadchiff', 's:piano'], arp: ['s:leadchiff', 's:piano'] } },
  };
  // Auto: the palette a style / mood leans to
  function autoPalette(mode, mood) {
    if (isJazz(mode)) return mode === 'jazzpiano' ? 'jazzpiano' : 'jazz';
    if (GENRES[mode]) return mode;   // a genre's own instruments and kit
    const w = mood ? { Calm: ['acoustic', 'lofi'], Dreamy: ['orchestral', 'lofi', 'electronic'], Driving: ['electronic'], Dark: ['orchestral', 'electronic'], Bright: ['acoustic', 'world', 'electronic'] }[mood]
      : mode === 'ambient' ? ['orchestral', 'orchestral', 'electronic', 'electronic', 'world', 'lofi']
      : ['acoustic', 'acoustic', 'lofi', 'lofi', 'electronic', 'electronic', 'electronic', 'world'];
    return pick(w || ['electronic']);
  }
  // how a sampled instrument is played: plucked / struck ones decay on their own,
  // bowed / blown / pad ones swell and sustain (ms, sustain %)
  const PLUCKED = /^(piano|rhodes|flepiano|epiano2|pianoeg|pianobr|guit|harp|marimba|celesta|glockenspiel|vibraphone|flvibes|kalimba|koto|dulcimer|steeldrums|pizzstr|bassacoustic|bassefinger|bassfret|bassslap|bassepick|sitar|banjo|shamisen)/;
  const sampleEnv = (id, role) => PLUCKED.test(id) ? [3, 900, 55, 600] : (role === 'drone' ? [350, 600, 90, 1400] : [60, 400, 85, 700]);

  const MOODS = [
    { name: 'Calm',    bpm: [64, 84],   scales: ['major', 'lydian', 'major pentatonic'], bpc: [2, 4],
      core: ['chords', 'melody'], extra: ['ambience', 'bass', 'arp', 'drone'], beat: 0.3 },
    { name: 'Driving', bpm: [116, 138], scales: ['minor', 'dorian'], bpc: [1, 2],
      core: ['beat', 'bass', 'arp'], extra: ['chords', 'pulse', 'line'], beat: 1 },
    { name: 'Dark',    bpm: [68, 96],   scales: ['phrygian', 'harmonic minor', 'minor'], bpc: [2, 4],
      core: ['drone', 'bass'], extra: ['line', 'beat', 'ambience', 'pulse'], beat: 0.5 },
    { name: 'Bright',  bpm: [100, 124], scales: ['major', 'mixolydian', 'major pentatonic'], bpc: [1, 2],
      core: ['beat', 'bass', 'chords'], extra: ['melody', 'arp', 'pulse'], beat: 1 },
    { name: 'Dreamy',  bpm: [58, 80],   scales: ['lydian', 'major', 'dorian'], bpc: [2, 4],
      core: ['chords', 'arp'], extra: ['ambience', 'drone', 'melody'], beat: 0 },
  ];

  // How each mood ENDS its chord cycle, and how often a chord carries its 7th.
  const MOOD_HARMONY = {
    Calm: { cadence: 'plagal', sevenths: 0.4 }, Driving: { cadence: 'authentic', sevenths: 0 },
    Dark: { cadence: 'phrygian', sevenths: 0.15 }, Bright: { cadence: 'authentic', sevenths: 0.1 },
    Dreamy: { cadence: 'plagal', sevenths: 0.6 },
  };
  const AMBIENT_HARMONY = { cadence: 'plagal', sevenths: 0.5 };
  // Chords need a seven-note scale to stack thirds on. A pentatonic melody sits
  // over its parent scale's chords; before this, Bloom's generator fell back to
  // MAJOR for any non-heptatonic key, so a minor-pentatonic piece got major-key
  // chords under a minor melody (E against E♭ in C).
  const CHORD_SCALE = { 'major pentatonic': 'major', 'minor pentatonic': 'minor' };
  const chordScaleOf = (sn) => CHORD_SCALE[sn] || sn;

  // ── RESTS — silence between notes (Bloom's per-layer `restProb`, % of onsets
  // left out). Generate's choice sets a base; each role takes its share — the
  // groove (beat, bass) holds, chords thin a little, a drone never rests (a rest
  // would drop a whole held chord). More / Lots also shorten melodic notes a
  // little (`part.shape.lenRatio`), so the gaps read as space.
  const RESTS = { fewer: 0, normal: 8, more: 28, lots: 50 };
  const REST_SHARE = { melody: 1, line: 1, arp: 1, pulse: 1, ambience: 1.2, chords: 0.55, beat: 0.35, bass: 0.5, drone: 0, loop: 0 };
  const LEN_SHORTEN = { more: 0.85, lots: 0.7 };

  const MODE_LABEL = { backbeat: 'Backbeat', rock: 'Rock', country: 'Country', hiphop: 'Hip hop', folkrock: 'Folk rock', indiepop: 'Indie pop', chillwave: 'Chillwave',
    bollywood: 'Bollywood', idm: 'IDM', funk: 'Funk', reggae: 'Reggae', bossanova: 'Bossa nova', synthwave: 'Synthwave', house: 'House', band: 'Random band', lineup: 'Full band', backup: 'Backup', jazzpiano: 'Jazz piano', jazzcombo: 'Jazz combo', mood: 'Mood', ambient: 'Ambient', composite: 'Composite' };
  const LEN_LABEL = { endless: 'Endless', song: 'Song', loop: 'Loop' };

  // ── THE RECIPE: what a press of Generate decides ─────────────────────────
  // the band styles CHOOSE a standard progression (Mood / Ambient compose one)
  function bandMode(m) { return m === 'band' || m === 'lineup' || m === 'backup'; }
  // roles with no melody in them — Backup is a rhythm section to play over
  const BACKUP_ROLES = ['beat', 'bass', 'chords', 'pulse', 'drone'];
  // JAZZ: swung eighths, seventh-chord changes (`jazzProg`), a walking bass, a comp
  function isJazz(m) { return m === 'jazzpiano' || m === 'jazzcombo'; }
  function planPiece(mode) {
    const G = GENRES[mode];
    if (G) {
      const st = G.core.slice();
      shuffle(G.extra.slice()).slice(0, irand(G.nx[0], G.nx[1])).forEach((k) => { if (!st.includes(k)) st.push(k); });
      return { bpm: irand(G.bpm[0], G.bpm[1]), scale: pick(G.scales), bpc: pick(G.bpc), styles: st, genre: mode };
    }
    if (mode === 'jazzpiano') {   // one pianist: left-hand bass, a comp, a right-hand line
      // ONE PIANIST (user: "a single layer … an improvised composition based on the changes"):
      // Bloom's Mixed material — chords on the changes and strong beats, a line between them
      return { bpm: irand(84, 152), scale: pick(['major', 'major', 'minor', 'dorian']), bpc: pick([1, 2, 2]), styles: ['piano'], jazz: true };
    }
    if (mode === 'jazzcombo') {   // drums, upright bass, piano or guitar comp, a horn
      return { bpm: irand(96, 176), scale: pick(['major', 'major', 'minor', 'dorian']), bpc: pick([1, 2]), styles: ['beat', 'bass', 'chords', pick(['melody', 'melody', 'line'])], jazz: true };
    }
    if (mode === 'backup') {   // drums, bass and chords — room for someone else's tune
      return { bpm: irand(80, 132), scale: pick(['major', 'minor', 'dorian', 'mixolydian']), bpc: pick([1, 2, 2]),
        styles: ['beat', 'bass', 'chords'] };
    }
    if (mode === 'lineup') {
      return { bpm: irand(88, 128), scale: pick(['major', 'minor', 'dorian', 'mixolydian']), bpc: pick([1, 2]),
        styles: ['beat', 'bass', 'chords', pick(['melody', 'line'])] };
    }
    if (mode === 'ambient') {
      const st = ['drone', 'ambience'].concat(shuffle(['chords', 'line', 'arp']).slice(0, irand(1, 2)));
      if (freeLoops().length && Math.random() < 0.6) st.push('loop');   // a bed: a nature shelf, or a free recording of yours
      return { bpm: irand(52, 76), scale: pick(['major', 'lydian', 'dorian', 'minor', 'major pentatonic']), bpc: pick([2, 4]), styles: st };
    }
    if (mode === 'mood') {
      const m = pick(MOODS);
      const st = m.core.slice();
      shuffle(m.extra).forEach((k) => {
        if (st.length >= 5 || st.includes(k)) return;
        if (k === 'beat' && Math.random() >= m.beat) return;
        if (Math.random() < 0.6) st.push(k);
      });
      if (!st.includes('beat') && Math.random() < m.beat && st.length < 5) st.unshift('beat');
      return { bpm: irand(m.bpm[0], m.bpm[1]), scale: pick(m.scales), bpc: pick(m.bpc), styles: st, mood: m.name };
    }
    // Random band: 3–5 layers, always something carrying the harmony.
    const n = irand(3, 5);
    const st = [pick(['bass', 'chords', 'drone'])];
    shuffle(Object.keys(STYLE)).forEach((k) => { if (st.length < n && !st.includes(k)) st.push(k); });
    return { bpm: irand(70, 140), scale: pick(['major', 'minor', 'dorian', 'mixolydian', 'lydian', 'phrygian', 'major pentatonic', 'minor pentatonic']),
      bpc: pick([1, 2, 2, 4]), styles: st };
  }

  // ── ENGINE ACCESS ────────────────────────────────────────────────────────
  function engineReady() {
    try {
      return typeof _makeAmbientEngine === 'function' && typeof _masterEng !== 'undefined' &&
        typeof _ambStartGenerator === 'function' && !!window._v2 && typeof window._v2.addDefault === 'function';
    } catch (e) { return false; }
  }
  function setEngineCfg(cfg) {
    masterAmbient = cfg;
    masterBloomAreas = { areas: [cfg], activeIdx: 0, orch: { mode: 'single', shuffle: false } };
    return E.getCfg();   // normalizes in place of the old objects — take refs again after this
  }
  function setTempo(bpm) {
    const t = $('tempo-input'); if (t) t.value = String(bpm | 0);
    try { if (Tone.Transport) Tone.Transport.bpm.value = bpm; } catch (e) {}
  }
  function quietGlobals() {
    // The Bloops workspace may have left these on; Lessen has no count-in and is 4/4.
    try { _countIn = false; } catch (e) {}
    try { _meterNum = 4; _meterDen = 4; } catch (e) {}
  }

  // ── HARMONY ──────────────────────────────────────────────────────────────
  // Run `fn` with the piece's key read as its chord scale (see CHORD_SCALE):
  // Bloom's catalog resolves degrees against the area key, and only conforms to a
  // seven-note one — a pentatonic key would resolve against the Bloops workspace.
  function withChordScale(fn) {
    const c = E.getCfg(), was = c.keyScale;
    c.keyScale = chordScaleOf(was);
    try { return fn(); } finally { E.getCfg().keyScale = was; }
  }
  function romanOf(chords) {
    try {
      const c = E.getCfg(), kr = _ambKeyRootPc(c), ks = chordScaleOf(c.keyScale);
      return chords.map((x) => _ambPeRoman(x, kr, ks)).filter(Boolean).join('–');
    } catch (e) { return ''; }
  }
  // CHOOSE: a standard from Bloom's catalog that works in the key — the same
  // list and filter as the Bloom progression picker. Mostly diatonic; now and
  // then one with a borrowed chord. A loop takes a short one.
  function catalogProg(length, count) {
    const groups = withChordScale(() => _ambProgCatalogForKey(E.getCfg()) || []);
    const grp = (n) => ((groups.find((g) => g[0] === n) || [])[1]) || [];
    // no diminished or augmented triads — a standard bent into a mode can grow one
    const plain = (e) => e.chords.every((c) => { const v = c.intervals || []; return v.includes(7) || !(v.includes(6) || v.includes(8)); });
    const inKey = grp('In key').filter(plain), borrowed = grp('Borrowed').filter(plain);
    let pool = (borrowed.length && Math.random() < 0.2) ? borrowed : inKey;
    if (count > 0) {   // an exact length was asked for: only standards of that length (none → the caller composes one)
      pool = inKey.concat(borrowed).filter((e) => e.chords.length === count);
    } else if (length === 'loop') { const short = pool.filter((e) => e.chords.length <= 4); if (short.length) pool = short; }
    if (!pool.length) return null;
    return pick(pool).chords.map((c) => ({ root: c.root, intervals: c.intervals.slice() }));
  }
  // CREATE: a functional progression. Tonic first; each chord moves by function
  // (tonic → subdominant/dominant, subdominant → dominant, dominant → tonic) and
  // the last chord is the cadence that leads back round to the tonic — dominant
  // (authentic), subdominant (plagal) or ♭II in Phrygian. No diminished triads.
  function functionalProg(n, cadence, sevenths) {
    const c = E.getCfg(), root = _ambKeyRootPc(c), sn = chordScaleOf(c.keyScale);
    let iv = (typeof SCALES !== 'undefined') ? SCALES[sn] : null;
    if (!Array.isArray(iv) || iv.length !== 7) iv = [0, 2, 4, 5, 7, 9, 11];
    const at = (d, k) => iv[(d + k) % 7] + (d + k >= 7 ? 12 : 0);
    const usable = (d) => (at(d, 4) - iv[d]) === 7;   // a perfect fifth: no dim or aug triads
    const chordOf = (d) => {
      const ints = [0, at(d, 2) - iv[d], at(d, 4) - iv[d]];
      if (Math.random() < sevenths) ints.push(at(d, 6) - iv[d]);
      return { root: (root + iv[d]) % 12, intervals: ints.map((x) => ((x % 12) + 12) % 12) };
    };
    const FN = { T: [0, 2, 5], S: [1, 3], D: [4, 6] };
    Object.keys(FN).forEach((k) => { FN[k] = FN[k].filter(usable); });
    const fnOf = (d) => (FN.T.includes(d) ? 'T' : FN.S.includes(d) ? 'S' : 'D');
    const NEXT = { T: [['S', 0.5], ['D', 0.25], ['T', 0.25]], S: [['D', 0.55], ['T', 0.25], ['S', 0.2]], D: [['T', 0.8], ['S', 0.2]] };
    const weighted = (pairs) => { let r = Math.random(), acc = 0; for (const [k, w] of pairs) { acc += w; if (r < acc) return k; } return pairs[0][0]; };
    const fromFn = (f, prev) => { const opts = (FN[f] || []).filter((d) => d !== prev && d !== 0); return opts.length ? pick(opts) : null; };
    const anyOther = (prev) => { const o = [1, 2, 3, 4, 5, 6].filter((d) => d !== prev && usable(d)); return o.length ? pick(o) : 0; };
    // the cadence chord, by preference
    const cadenceDeg = () => {
      if (cadence === 'phrygian' && sn === 'phrygian') return 1;               // ♭II → i
      if (cadence === 'plagal') return [3, 1].find((d) => FN.S.includes(d));   // IV, else ii
      return [4, 6].find((d) => FN.D.includes(d)) ?? [3, 1].find((d) => FN.S.includes(d));
    };
    const degs = [0];
    while (degs.length < n - 1) {
      const prev = degs[degs.length - 1];
      let f = weighted(NEXT[fnOf(prev)]);
      if (degs.length === n - 2 && cadence === 'authentic') f = 'S';         // set the cadence up
      degs.push(fromFn(f, prev) ?? fromFn('T', prev) ?? anyOther(prev));
    }
    let last = cadenceDeg();
    if (last == null || last === degs[degs.length - 1]) last = fromFn('S', degs[degs.length - 1]) ?? anyOther(degs[degs.length - 1]);
    if (n > 1) degs.push(last);
    return degs.map(chordOf);
  }

  function baseCfg(plan, length) {
    const c = _defaultAmbientConfig();
    ['bed', 'motif', 'texture', 'beat'].forEach((k) => { if (c[k]) { c[k].present = false; c[k].on = false; } });
    c.extras = []; c.seqs = []; c.samples = []; c.layers = [];
    c.seed = irand(1, 2147483646);
    c.keyOn = true; c.keyFollow = false; c.keyRoot = irand(0, 11); c.keyScale = plan.scale;
    c.barsPerChord = plan.bpc;
    c.bpm = plan.bpm;
    c.fadeInMs = length === 'song' ? 1500 : 0;
    // the SPACE — a Pro character (frequency-dependent decay) chosen by the style / mood
    // sizes kept so tails clear in a few seconds (a size-80 hall rang ~7 s and buried every change)
    const SPACE = { Calm: ['pro-hall', 40, 58], Dreamy: ['pro-hall', 48, 66], Driving: ['pro-room', 20, 34], Dark: ['pro-chamber', 34, 50], Bright: ['pro-plate', 28, 42] };
    const sp = plan.mood ? SPACE[plan.mood] : (plan.styles.includes('drone') && !plan.styles.includes('beat') ? ['pro-hall', 45, 64] : [pick(['pro-room', 'pro-plate', 'pro-chamber']), 24, 42]);
    c.reverb = { type: sp[0], size: irand(sp[1], sp[2]), damp: irand(40, 65) };
    return c;
  }

  // GENTLER DRAWS: the strongest vibratos (Vibra Sine, Lagoon VHS) only in Ambient,
  // and at most one wobbly patch per piece — `vibDrawn` is reset per Generate
  const STRONG_VIB = ['f-vibra', 'f-lagoonvhs'];
  let vibDrawn = false;
  function pickPatch(pool, mode) {
    const wob = (id) => { if (id[0] === '@' || id.slice(0, 2) === 's:') return false; const p = patchOf('user:' + id); return !!(p && vibOfPatch(p).amount); };
    let opts = pool.filter((id) => mode === 'ambient' || !STRONG_VIB.includes(id));
    if (vibDrawn) { const calm = opts.filter((id) => !wob(id)); if (calm.length) opts = calm; }
    const id = pick(opts.length ? opts : pool);
    if (wob(id)) vibDrawn = true;
    return id;
  }
  function addLayer(k, length, mode, pal, rests, sound) {
    const R = STYLE[k]; if (!R) return null;
    const P = PALETTES[pal] || PALETTES.electronic;
    const L0 = _v2.addDefault(E); if (!L0) return null;
    let cfg = E.getCfg();
    const L = (cfg.layers || []).find((x) => x && x.id === L0.id) || L0;
    const taken = new Set((cfg.layers || []).filter((x) => x !== L).map((x) => String(x.name || '')));
    let nm = R.name, i = 2;
    while (taken.has(nm)) nm = R.name + ' ' + (i++);
    L.name = nm;
    L.instrument = L.instrument || {};
    if (k === 'loop') {
      // ◐ A LOOP LAYER plays a recording whole (18-layer-v2's loop voice): a bpm loop is
      // rate-matched to the piece, a free one is its own cycle. Nothing below applies —
      // no tone, no envelope, no rests, no Flux (the loop IS the material).
      const want = (sound && /^loop:/.test(sound)) ? sound.slice(5) : pickLoop(mode);
      L.instrument = Object.assign({}, L.instrument, { voice: 'loop', loopId: want || '' });
      if (R.level) L.instrument.level = R.level;
      if (R.rev) L.revSend = Math.round(rand(R.rev[0], R.rev[1]) + (mode === 'ambient' ? 6 : 0));
      const LL = (E.getCfg().layers || []).find((x) => x && x.id === L0.id) || L;
      LL.chg = Object.assign({}, LL.chg, { ev: 0 });
      return LL;
    }
    // the palette's pool for this role; Electronic MIXES its few samples into the synth pool
    const ppool = P.pools && P.pools[k];
    const pool = ppool ? (P.mix ? (R.pool || []).concat(ppool) : ppool) : R.pool;
    const chosen = sound && !/^kit:/.test(sound) ? sound : null;   // Config ▸ Layers: this layer's sound
    if (pool || chosen) {
      const pk = chosen || pickPatch(pool, mode);
      if (pk.slice(0, 2) === 's:') {
        const id = pk.slice(2), e = sampleEnv(id, k);
        L.instrument.tone = 'sample:' + id;
        Object.assign(L.instrument, { attack: e[0], decay: e[1], sustain: e[2], release: e[3] });
      } else {
      // `@analog` = the new-engine voice, given a character that suits the role
      L.instrument.tone = pk === '@analog' ? analogTone(rand(R.an.b[0], R.an.b[1]), rand(R.an.k[0], R.an.k[1])) : 'user:' + pk;
      // analog is not a patch, so it brings no envelope — give it one for the role (ms / sustain %)
      if (pk === '@analog') { const e = R.an.env; Object.assign(L.instrument, { attack: e[0], decay: e[1], sustain: e[2], release: e[3] }); }
      }
    }
    if (R.register) L.instrument.register = R.register;
    if (R.level) L.instrument.level = R.level;
    // the patch's own envelope, as `V2.addStyled` does (a new layer's pad ADSR pumps a bass)
    try {
      const up = (L.instrument.tone && typeof _resolveUserPatch === 'function') ? _resolveUserPatch(L.instrument.tone) : null;
      if (up && up.params) ['attack', 'decay', 'sustain', 'release'].forEach((x) => { if (Number.isFinite(up.params[x])) L.instrument[x] = up.params[x]; });
    } catch (e) {}
    // BACKUP CHORDS ARE A COMP, NOT A PART: one chord on each change, held to the
    // next (Bloom's "plays the changes" shape), quiet, and the same every pass —
    // room for a tune on top. Every other style keeps its role's own builder.
    const comp = mode === 'backup' && k === 'chords';
    if (k === 'chords') {
      // CHORDS ARE A COMP (2026-12-27, "chords layers are way too fast"): a chord struck on a
      // one-bar hit pattern and held (`writeChordComp`); Backup's stays minimal and quiet
      R.make(E, L);
      writeChordComp(L, comp ? pick(['whole', 'whole', 'halves']) : pick(COMP_PICK[mode] || (GENRES[mode] && GENRES[mode].comp) || COMP_PICK.band));
      if (comp) L.instrument.level = Math.min(L.instrument.level || 70, 52);
    } else R.make(E, L);
    if (k === 'beat' && GENRES[mode] && GENRES[mode].drums && isKit(L)) writeKitCells(L, genreDrums(GENRES[mode]));   // the genre's groove
    if (k === 'bass' && !comp) { if (isJazz(mode)) applyBassFigure(L, 'walk'); else writeBassFigure(L, mode); }
    if (k === 'piano' && L.part) {
      // IMPROVISING: an eighth-note grid with room in it, four-note voicings, a new take
      // every pass, and a phrase that runs the whole cycle before anything recurs
      L.part.barsMode = 'fill';
      L.part.rhythm = { kind: 'euclid', steps: 8, pulses: irand(4, 6), rotate: 0, vary: 1 };
      L.part.pitch = Object.assign({}, L.part.pitch, { voices: 4 });
      L.part.shape = Object.assign({}, L.part.shape, { lenRatio: 80 });
      L.chg = { ev: 1, am: 60 };
      delete L.restProb;
      // which hand leads: a melody over the chords, or a bass line under them
      if (Math.random() < 0.4) writeHands(L, 'under');
      // the left hand's chords: half the time struck together, often a light strum, sometimes rolled
      const rr = Math.random();
      if (rr > 0.5) { writeStrum(L, rr > 0.85 ? 5 * irand(14, 20) : 5 * irand(2, 5), pick(['up', 'up', 'mix'])); L.strumLoose = 5 * irand(3, 8); }
    }
    if (isJazz(mode)) {
      // the drummer: a swung ride (the hat lane) — ding, ding-a ding, ding-a — a light kick, a snare now and then
      if (k === 'beat' && L.part && L.part.rhythm) {
        const rows = KIT_LANES.map(() => new Array(16).fill(0));
        [0, 4, 6, 8, 12, 14].forEach((i) => { rows[2][i] = 1; });
        rows[0][0] = 1; if (Math.random() < 0.5) rows[1][14] = 1; else rows[1][10] = 1;
        writeKitCells(L, rows);
      }
      if (k === 'chords' && L.part && L.part.pitch) L.part.pitch.voices = 4;   // sevenths need the fourth voice
      if (k === 'chords' && L.part && L.part.shape) L.part.shape.lenRatio = 55;  // a comp that breathes
      if (mode === 'jazzpiano' && k === 'bass') L.instrument.register = 2;      // the left hand
    }
    // how much of the layer goes to the space — by role (Ambient pieces a little wetter)
    // (measured 2026-12-05: the first ranges put the reverb level WITH the dry mix — every
    // layer feeds one convolver, so the sends add up; these sit it ~12 dB under in band
    // styles and ~6 dB under in Ambient)
    if (R.rev) L.revSend = Math.round(rand(R.rev[0], R.rev[1]) + (mode === 'ambient' ? 6 : 0));
    // rests by role, a little jitter so layers don't rest in lockstep
    const rb = RESTS[rests] != null ? RESTS[rests] : RESTS.normal, share = REST_SHARE[k] != null ? REST_SHARE[k] : 1;
    if (rb > 0 && share > 0 && k !== 'chords') L.restProb = Math.max(0, Math.min(80, Math.round(rb * share * rand(0.8, 1.2))));
    if (LEN_SHORTEN[rests] && ['melody', 'line', 'arp', 'pulse'].includes(k) && L.part && L.part.shape && L.part.shape.lenRatio > 0) {
      L.part.shape = Object.assign({}, L.part.shape, { lenRatio: Math.round(L.part.shape.lenRatio * LEN_SHORTEN[rests]) });
    }
    cfg = E.getCfg();
    const L2 = (cfg.layers || []).find((x) => x && x.id === L0.id);
    if (L2 && k === 'beat' && ((P.kits && P.kits.length) || (sound && /^kit:/.test(sound)))) {
      L2.instrument = Object.assign({}, L2.instrument, { kit: sound && /^kit:/.test(sound) ? sound.slice(4) : pick(P.kits) });   // the chosen kit, or the palette's drums
    }
    if (L2) {
      // Flux (Bloom V3 calls it Changes): a loop is Still, the same notes every pass;
      // an endless piece lets its top lines run restless now and then.
      if (length === 'loop' || comp) L2.chg = Object.assign({}, L2.chg, { ev: 0 });   // a loop, and Backup's comp: Still
      else if (length === 'endless' && (k === 'melody' || k === 'line' || k === 'ambience') && Math.random() < 0.5) {
        L2.chg = Object.assign({}, L2.chg, { ev: 1, am: 100 });   // Fast
      } else if (k !== 'piano') L2.chg = Object.assign({}, L2.chg, { ev: 4, am: 100 });   // Slow — explicitly (no chg plays Still); the piano keeps its own
      // a drone FOLLOWS the chords by default (Ambient: half the time it Drifts) —
      // as built it holds one chord for ever, whatever Flux says. After Flux,
      // because Drift sets its own (Fast).
      if (k === 'drone' && isDrone(L2)) writeMotion(L2, (mode === 'ambient' && Math.random() < 0.5) ? 'drift' : 'follow', cfg);
    }
    return L2 || L;
  }

  // ── STEREO — where each layer sits (`L.panMode` + `L.space`, Bloom's own pair:
  // 'pan' → `space` is a position −100…100; 'spread' → `space` is how wide each
  // note scatters, 0 = mono). Before this every layer was mono, dead centre. The
  // foundation stays in the middle (bass, beat, drone), beds spread wide, and the
  // lines that move are panned off-centre, alternating sides so they answer each
  // other. Ambient sits wider. Returns [layer, mode, value] per placed layer.
  const PLACE = { bass: ['pan', 0, 0], beat: ['spread', 8, 18], drone: ['spread', 20, 35], chords: ['spread', 35, 60], ambience: ['spread', 60, 90],
    melody: ['pan', 8, 22], line: ['pan', 15, 35], arp: ['pan', 30, 55], pulse: ['pan', 25, 50], loop: ['spread', 10, 40] };
  function placeStereo(layers, mode) {
    let side = Math.random() < 0.5 ? -1 : 1;
    const out = [];
    layers.forEach((L) => {
      const P = PLACE[String(L.name || '').split(' ')[0].toLowerCase()]; if (!P) return;
      let v = Math.round(rand(P[1], P[2]) * (mode === 'ambient' ? 1.25 : 1));
      if (P[0] === 'pan') { if (v) { v = Math.min(80, v) * side; side = -side; } } else v = Math.min(100, v);
      out.push([L, P[0], v]);
    });
    return out;
  }
  // ── CHANGES — how many progressions, how often each plays, in what order ──
  // `form` {order: 'AABA', plays: {A: 1, B: 2}}: every letter is its own
  // progression, made the way a whole piece's is (a standard for the band
  // styles, composed for Mood / Ambient) and kept distinct from the others; each
  // time a letter comes up it loops `plays` times. Config ▸ Changes sets it
  // (`lessen.form`: n 0 = Auto). Auto picks a form for the length and style; a
  // Short loop is always one progression.
  const FORM_PRESETS = { 1: ['A'], 2: ['AABA', 'ABAB', 'AB', 'AABB'], 3: ['ABAC', 'ABC', 'AABC', 'ABCA'], 4: ['ABCD', 'ABAC D', 'AABBCD', 'ABCB D'].map((x) => x.replace(/ /g, '')) };
  // ── WRITTEN CHANGES (Config ▸ Changes ▸ "A chords") ───────────────────────────
  // A section can be written instead of generated: chord names with an optional
  // length in bars — `Dm7:2 G7:2 Cmaj7:4` (`:½` / `:0.5` for half a bar) — or roman
  // numerals in the piece's key — `ii V I vi`. Names fix the KEY (the first written
  // chord's root, minor if it is minor); numerals follow the key Generate picks.
  // `formOpt.chords` {A: 'text'}; empty = generated. Parsed to tokens here, turned
  // into chords (root pc, intervals, bars) once the key is known.
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const QUAL_IV = [['maj7', [0, 4, 7, 11]], ['M7', [0, 4, 7, 11]], ['Δ7', [0, 4, 7, 11]], ['Δ', [0, 4, 7, 11]], ['maj9', [0, 4, 7, 11]],
    ['m7b5', [0, 3, 6, 10]], ['m7♭5', [0, 3, 6, 10]], ['ø7', [0, 3, 6, 10]], ['ø', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]], ['°7', [0, 3, 6, 9]],
    ['mMaj7', [0, 3, 7, 11]], ['m(maj7)', [0, 3, 7, 11]], ['+maj7', [0, 4, 8, 11]], ['m7', [0, 3, 7, 10]], ['m9', [0, 3, 7, 10]], ['-7', [0, 3, 7, 10]], ['m6', [0, 3, 7, 9]], ['min', [0, 3, 7]],
    ['dim', [0, 3, 6]], ['°', [0, 3, 6]], ['aug', [0, 4, 8]], ['+', [0, 4, 8]], ['sus2', [0, 2, 7]], ['sus4', [0, 5, 7]], ['sus', [0, 5, 7]],
    ['7', [0, 4, 7, 10]], ['9', [0, 4, 7, 10]], ['6', [0, 4, 7, 9]], ['m', [0, 3, 7]], ['-', [0, 3, 7]], ['', [0, 4, 7]]];
  const ROMAN_DEG = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 };
  function parseChanges(text) {
    const toks = String(text || '').trim().split(/[\s,|]+/).filter(Boolean), out = [], bad = [];
    toks.forEach((t) => {
      let body = t, bars = 0;
      const ci = t.lastIndexOf(':');
      if (ci > 0) {
        body = t.slice(0, ci); const b = t.slice(ci + 1).replace('½', '.5');
        bars = parseFloat(b.startsWith('.') ? '0' + b : b);
        if (!(bars > 0 && bars <= 16)) { bad.push(t); return; }
        bars = Math.round(bars * 2) / 2;
      }
      const ns = /^[A-G][#♯b♭]?(-[A-G][#♯b♭]?)+$/.test(body) ? body.split('-') : null;
      if (ns) {   // a NOTE LIST, C-E-G-A: the first is the root (what the keyboard writes for any chord)
        const pcs = ns.map((x) => (PC[x[0]] + (x[1] === '#' || x[1] === '♯' ? 1 : x[1] ? -1 : 0) + 12) % 12);
        const iv = [...new Set(pcs.map((p) => (p - pcs[0] + 12) % 12))].sort((a, b) => a - b);
        out.push({ name: body, root: pcs[0], intervals: iv, bars }); return;
      }
      let m = /^([A-G])([#♯b♭]?)(.*)$/.exec(body);
      if (m) {   // a chord name
        const q = QUAL_IV.find(([suf]) => m[3] === suf); if (!q) { bad.push(t); return; }
        const pc = (PC[m[1]] + (m[2] === '#' || m[2] === '♯' ? 1 : m[2] ? -1 : 0) + 12) % 12;
        out.push({ name: body, root: pc, intervals: q[1].slice(), bars }); return;
      }
      m = /^([#♯b♭]?)(vii|iii|vi|iv|ii|v|i|VII|III|VI|IV|II|V|I)(°|o|ø|\+)?(maj7|7)?$/.exec(body);
      if (m) {   // a roman numeral
        const low = m[2] === m[2].toLowerCase(), deg = ROMAN_DEG[m[2].toLowerCase()], acc = m[1] === '#' || m[1] === '♯' ? 1 : m[1] ? -1 : 0;
        const dim = m[3] === '°' || m[3] === 'o';
        let iv = dim ? [0, 3, 6] : m[3] === 'ø' ? [0, 3, 6, 10] : m[3] === '+' ? [0, 4, 8] : (low ? [0, 3, 7] : [0, 4, 7]);
        if (m[4] === '7' && iv.length === 3) iv = iv.concat(dim ? [9] : [10]);
        if (m[4] === 'maj7' && iv.length === 3) iv = iv.concat([11]);
        out.push({ name: body, deg, acc, intervals: iv, bars }); return;
      }
      bad.push(t);
    });
    return { chords: out, bad };
  }
  // ── WRITING A CHORD BACK (plain b / # — what any keyboard types) ──
  const NAME_ASCII = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const NAME_UI = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const CB_TYPES = [['', 'maj'], ['m', 'm'], ['7', '7'], ['maj7', 'maj7'], ['m7', 'm7'], ['6', '6'], ['m6', 'm6'], ['dim', 'dim'], ['dim7', 'dim7'],
    ['m7b5', 'm7♭5'], ['aug', 'aug'], ['sus2', 'sus2'], ['sus4', 'sus4']];
  const ivKey = (iv) => [...new Set((iv || []).map((x) => ((x % 12) + 12) % 12))].sort((a, b) => a - b).join(',');
  function typeOf(iv) { const k = ivKey(iv); const t = CB_TYPES.find(([suf]) => ivKey((QUAL_IV.find((q) => q[0] === suf) || [0, []])[1]) === k); return t ? t[0] : null; }
  const fmtLen = (b) => (b === 0.5 ? '½' : String(b).replace('.5', '½'));
  function tokenOf(c) {
    const t = typeOf(c.intervals), r = ((c.root % 12) + 12) % 12;
    const name = t != null ? NAME_ASCII[r] + t : [...new Set((c.intervals || []).map((x) => (r + x) % 12))].map((p) => NAME_ASCII[p]).join('-');
    return name + (c.bars > 0 ? ':' + fmtLen(c.bars) : '');
  }
  function uiName(c) { const t = typeOf(c.intervals), r = ((c.root % 12) + 12) % 12; return t != null ? NAME_UI[r] + (CB_TYPES.find((x) => x[0] === t) || ['', ''])[1].replace(/^maj$/, '') : [...new Set(c.intervals.map((x) => (r + x) % 12))].map((p) => NAME_UI[p]).join('–'); }
  // the parsed tokens → chords; numerals read in key `k` ({kr, iv})
  // A NUMERAL WITH ♭/♯ counts from the MAJOR scale (♭VII = a whole step under the root
  // in any key — the convention every progression list is written in); a plain numeral
  // stays in the piece's own scale (III in C minor is E♭). Before 2026-12-27 the flat
  // was applied to the mode's own degree, so ♭VII in mixolydian / minor fell a semitone
  // too low (G mixolydian's I ♭VII IV played G E C).
  const MAJ_DEG = [0, 2, 4, 5, 7, 9, 11];
  function writtenChords(parsed, k) {
    return parsed.chords.map((c) => {
      const root = c.deg != null ? (((k.kr + (c.acc ? MAJ_DEG[c.deg] : k.iv[c.deg]) + c.acc) % 12) + 12) % 12 : c.root;
      return Object.assign({ root, intervals: c.intervals.slice() }, c.bars > 0 ? { bars: c.bars } : {});
    });
  }
  // A LENGTHS line: bars per chord, `2 2 1 1 2` (½ / .5 allowed) — null when empty or unreadable
  function parseLens(text) {
    const t = String(text || '').trim(); if (!t) return null;
    const v = t.split(/[\s,|+]+/).filter(Boolean).map((x) => { const y = x.replace('½', '.5'); return Math.round(parseFloat(y.startsWith('.') ? '0' + y : y) * 2) / 2; });
    return v.length && v.every((x) => x > 0 && x <= 16) ? v : null;
  }
  function lensReadback(text, chordsText) {
    if (!String(text || '').trim()) return 'empty — each chord plays the default length';
    const v = parseLens(text); if (!v) return 'can’t read that — bars per chord, like 2 2 1 1 2 (½ for half a bar)';
    const fmtB = (b) => (b === 0.5 ? '½' : String(b).replace('.5', '½'));
    const wc = parseChanges(chordsText), written = String(chordsText || '').trim() && !wc.bad.length ? wc.chords.length : 0;
    const n = written || v.length, per = [...Array(n)].map((_, i) => v[i % v.length]);
    return n + (n === 1 ? ' chord' : ' chords') + ' · ' + per.map(fmtB).join(' + ') + ' = ' + fmtB(per.reduce((a, b) => a + b, 0)) + ' bars' +
      (written && written !== v.length ? ' (the lengths repeat over your ' + written + ' chords)' : '');
  }
  // what a line will play, read back for its hint
  function changesReadback(text) {
    if (!String(text || '').trim()) return 'empty — Generate writes these changes';
    const p = parseChanges(text);
    if (p.bad.length) return 'can’t read ' + p.bad.map((x) => '“' + x + '”').join(', ') + ' — try names like Dm7:2 or numerals like ii V I';
    const tot = p.chords.reduce((t, c) => t + (c.bars || 0), 0), un = p.chords.some((c) => !c.bars);
    const fmtB = (b) => (b === 0.5 ? '½' : String(b).replace('.5', '½'));
    return p.chords.map((c) => c.name + (c.bars ? ' (' + fmtB(c.bars) + ')' : '')).join(' → ') +
      (un ? ' · a chord with no :length plays the default' : ' · ' + fmtB(tot) + (tot === 1 ? ' bar' : ' bars'));
  }
  function formLabel(f) { return f.order.split('').map((L) => L + ((f.plays[L] || 1) > 1 ? '×' + f.plays[L] : '')).join(' '); }
  // the letters a set form will use (to read its written changes before the key is chosen)
  function resolveFormLetters(opt) { const f = resolveForm(opt, 'band', 'song'); return [...new Set(f.order.split(''))]; }
  function resolveForm(opt, mode, length) {
    if (length === 'loop') return { order: 'A', plays: { A: 1 } };
    if (opt && opt.n > 0) {
      const n = Math.max(1, Math.min(4, opt.n | 0)), ok = 'ABCD'.slice(0, n);
      let order = String(opt.order || '').toUpperCase().split('').filter((c) => ok.includes(c)).join('');
      if (!order) order = FORM_PRESETS[n][0];
      const plays = {}; [...new Set(order.split(''))].forEach((L) => { plays[L] = Math.max(1, Math.min(4, ((opt.plays || {})[L] | 0) || 1)); });
      return { order, plays };
    }
    const order = pick(mode === 'ambient' ? ['A', 'A', 'AB', 'AABB'] : length === 'song' ? ['AABA', 'ABAB', 'AB', 'ABAC'] : ['A', 'AB', 'AABA', 'ABAC']);
    const plays = {}; [...new Set(order.split(''))].forEach((L) => { plays[L] = order.length <= 2 && Math.random() < 0.5 ? 2 : 1; });
    return { order, plays, auto: true };
  }
  // one section's progression; with several sections, shorter, and not a repeat of another
  // the jazz changes, as numerals in the key (minor keys get the minor ii–V)
  const JAZZ_MAJ = ['ii7 V7 Imaj7 Imaj7', 'Imaj7 vi7 ii7 V7', 'iii7 vi7 ii7 V7', 'Imaj7 IV7 iii7 vi7 ii7 V7 Imaj7 Imaj7', 'ii7 V7 iii7 vi7 ii7 V7 Imaj7 vi7',
    'Imaj7 bIII7 ii7 V7', 'Imaj7 I7 IVmaj7 iv7 iii7 vi7 ii7 V7', 'vi7 ii7 V7 Imaj7'];
  const JAZZ_MIN = ['iiø7 V7 i7 i7', 'i7 iv7 iiø7 V7', 'i7 bVImaj7 iiø7 V7', 'i7 i7 iv7 iv7 iiø7 V7 i7 V7'];
  function jazzProg(n, others) {
    const k = keyOf(E.getCfg()), list = k.minor ? JAZZ_MIN : JAZZ_MAJ;
    const fits = list.filter((x) => !(n > 0) || x.split(' ').length === n);
    for (let t = 0; t < 6; t++) {
      const c = writtenChords(parseChanges(pick(fits.length ? fits : list)), k);
      if (!(others || []).some((o) => romanOf(o) === romanOf(c))) return c;
    }
    return writtenChords(parseChanges(pick(list)), k);
  }
  function sectionProg(mode, length, plan, multi, others, want) {
    if (isJazz(mode)) return jazzProg(want, others);
    if (GENRES[mode] && GENRES[mode].progs) return genreProg(GENRES[mode], plan, want, others);
    const n = want > 0 ? want : length === 'loop' ? 4 : multi ? pick([4, 4, 3]) : pick([4, 6, 8]);
    const h = mode === 'ambient' ? AMBIENT_HARMONY : (MOOD_HARMONY[plan.mood] || { cadence: 'authentic', sevenths: 0.2 });
    let best = null;
    for (let t = 0; t < 6; t++) {
      let c = null;
      try {
        if (bandMode(mode)) c = catalogProg(length, (multi || want > 0) ? n : 0);   // a lengths line asks for exactly that many chords
        if (!c) c = functionalProg(n, h.cadence, h.sevenths);
      } catch (e) { console.warn('[lessen] progression', e); }
      if (!c || !c.length) continue;
      best = c;
      if (!others.some((o) => romanOf(o) === romanOf(c))) break;
    }
    return best || [{ root: E.getCfg().keyRoot, intervals: [0, 4, 7] }];
  }
  // KEEP (Generate options): `keep.src` = the current piece's config, cloned.
  // Keep chords → its progression, key and scale (the chords are fixed pitches);
  // keep layers → its layers, refitted to the new chord cycle. Both = a new take.
  function generate(mode, length, keep, palette, rests) {
    keep = keep || {};
    const src = keep.src || null;
    const keepProg = !!(keep.prog && src && src.prog && (src.prog.chords || []).length);
    const keepLayers = !!(keep.layers && src && (src.layers || []).length);
    const plan = planPiece(mode);
    const pal = (palette && palette !== 'auto' && PALETTES[palette]) ? palette : autoPalette(mode, plan.mood);
    if (keepProg) { plan.scale = src.keyScale; plan.bpc = src.barsPerChord || plan.bpc; }
    // WRITTEN CHANGES with chord names fix the key: the first named chord's root, minor if it is
    const wr = {}; let wKey = null;
    if (!keepProg && keep.form && keep.form.n > 0 && length !== 'loop') {
      Object.keys(keep.form.chords || {}).forEach((L) => { const p = parseChanges(keep.form.chords[L]); if (p.chords.length && !p.bad.length) wr[L] = p; });
      const first = resolveFormLetters(keep.form).map((L) => wr[L]).find((p) => p && p.chords.some((c) => c.deg == null));
      const c0 = first && first.chords.find((c) => c.deg == null);
      if (c0) { wKey = c0.root; plan.scale = c0.intervals.includes(3) && !c0.intervals.includes(4) ? 'minor' : 'major'; }
    }
    const cfg0 = baseCfg(plan, length);
    if (keepProg) cfg0.keyRoot = src.keyRoot;
    if (wKey != null) cfg0.keyRoot = wKey;
    setTempo(plan.bpm);
    setEngineCfg(cfg0);
    // progression: the band styles CHOOSE a standard, Mood and Ambient CREATE one
    // CHANGES: one progression per section (A, B, …), unrolled in the form's
    // order with each section's repeats — the engine plays it as one long cycle
    let chords = keepProg ? clone(src.prog.chords) : null, form = keepProg ? ((keep.meta && keep.meta.form) || null) : null;
    if (!chords) {
      form = resolveForm(keep.form, mode, length);
      const letters = [...new Set(form.order.split(''))], secs = {};
      const kNow = keyOf(E.getCfg()), lensOf = (L) => (keep.form && keep.form.n > 0 && length !== 'loop' ? parseLens((keep.form.lens || {})[L]) : null);
      letters.forEach((L) => {
        const lv = lensOf(L);
        secs[L] = wr[L] ? writtenChords(wr[L], kNow) : sectionProg(mode, length, plan, letters.length > 1, Object.values(secs), lv ? lv.length : 0);
        // the LENGTHS line: every chord without its own `:length` takes the next one (they repeat)
        if (lv) secs[L] = secs[L].map((c, i) => (c.bars > 0 ? c : Object.assign({}, c, { bars: lv[i % lv.length] })));
      });
      chords = [];
      form.order.split('').forEach((L) => { for (let k = 0; k < (form.plays[L] || 1); k++) secs[L].forEach((c) => chords.push(clone(c))); });
      form.names = {}; form.lens = {}; form.secs = {};
      letters.forEach((L) => { form.names[L] = romanOf(secs[L]); form.lens[L] = secs[L].length; form.secs[L] = secs[L].map((c) => clone(c)); });
    }
    if (!chords || !chords.length) chords = [{ root: E.getCfg().keyRoot, intervals: [0, 4, 7] }];
    const progName = form && form.order.length > 1 ? formLabel(form) : romanOf(chords);
    try { _ambApplyGenProg(E, chords, progName || 'Lessen'); } catch (e) { console.warn('[lessen] apply progression', e); }
    const total = chords.length;
    const made = [];
    if (keepLayers) {
      E.getCfg().layers = clone(src.layers);
      const c2 = E.getCfg();
      refit(c2, cycleOf(src));   // layers sized to the old cycle follow the new one; drones re-count
      ensureVibPatches(c2);
      c2.layers.forEach((L) => made.push(L.name));
    } else {
      vibDrawn = false;
      const lu = luOpt.on ? lineupRoles(plan, mode) : null;   // Config ▸ Layers: your sounds; Generate decides what each plays
      if (lu) plan.styles = lu.roles;
      plan.styles.forEach((k, i) => { try { if (addLayer(k, length, mode, pal, rests, lu ? lu.sounds[i] : null)) made.push(STYLE[k].name); } catch (e) { console.warn('[lessen] layer ' + k, e); } });
    }
    const cfg = E.getCfg();
    // BREAKS by role — the lines and the beat sit out now and then; the bed never does
    let breaks = {};
    if (keepLayers) breaks = clone((keep.meta && keep.meta.breaks) || {});
    else if (length !== 'loop') (cfg.layers || []).forEach((L) => {
      const k = String(L.name || '').split(' ')[0].toLowerCase(), p = { melody: 0.45, line: 0.45, arp: 0.4, pulse: 0.35, beat: 0.35, bass: 0.2 }[k] || 0;
      if (Math.random() < p) breaks[L.id] = 5 * irand(3, 5);   // 15–25%
    });
    if (!keepLayers) placeStereo(cfg.layers || [], mode).forEach(([L, m, v]) => { L.panMode = m; L.space = v; });
    // the finish: master character, pump, shimmer (Keep layers keeps the old one), then per-layer carve / echoes / clouds
    const fx = keepLayers ? fxOf(keep.meta) : genFx(pal, mode, plan.mood, cfg.layers);
    let dyn = keepLayers ? clone((keep.meta && keep.meta.dyn) || {}) : {};
    if (!keepLayers) { dyn = finishLayers(cfg.layers || [], pal, mode, plan.mood, cycleOf(cfg)); (cfg.layers || []).forEach((L) => writePump(L, fx.pump)); }
    if (!keepLayers) fx.intensity = genIntensity(mode, length, plan.mood);
    const barSec = (60 / plan.bpm) * 4;
    const cycleBars = cycleOf(cfg) || total * plan.bpc;
    let durSec = 0, bars = cycleBars;
    if (length === 'song') {
      const target = rand(110, 160);
      bars = Math.max(cycleBars, Math.round(target / barSec / cycleBars) * cycleBars);
      durSec = bars * barSec;
    } else if (length === 'loop') {
      bars = Math.min(cycleBars, 8);
      durSec = bars * barSec;
    }
    // SALT: the jazz styles season their chords (Chords+ / Monk voicings, Bloom's Salt colours)
    const salt = keepLayers && keep.meta && keep.meta.salt ? clone(keep.meta.salt)
      : mode === 'jazzpiano' ? { mode: pick(['chordsplus', 'chordsplus', 'monk']), amount: 5 * irand(6, 14) }
      : mode === 'jazzcombo' ? { mode: 'chordsplus', amount: 5 * irand(4, 8) } : { mode: '', amount: 0 };
    try { applySalt(E.getCfg(), salt); } catch (e) {}
    try {
      const lc = E.getCfg();
      lc.ramps = keepLayers ? clone((keep.src && keep.src.cfg && keep.src.cfg.ramps) || (keep.src && keep.src.ramps) || []) : genAutomation(lc.layers, mode, autoGenPref());
    } catch (e) { console.warn('[lessen] automation', e); }
    const meta = {
      varOff: true, salt,   // Variation starts OFF on every new piece (user, 2026-12-28) mode, length, mood: plan.mood || null, bpm: plan.bpm,
      palette: keepLayers ? ((keep.meta && keep.meta.palette) || null) : pal,
      key: NOTE[cfg.keyRoot] + ' ' + plan.scale, prog: progName, layers: made, bars, durSec,
      breaks, fx, form, dyn, poly: keepLayers ? clone((keep.meta && keep.meta.poly) || {}) : clone(polyOut), rep: keepLayers ? clone((keep.meta && keep.meta.rep) || {}) : clone(repOut), improv: keepProg && keep.meta && keep.meta.improv ? clone(keep.meta.improv) : { on: false, vary: false },
    };
    // VARIATION: fills, sections, rhythm flux, develop — Keep layers keeps the old piece's
    if (keepLayers) ['var', 'rflux', 'dev', 'devOrig', 'secs', 'twins', 'fillId', 'secParts', 'fill'].forEach((k) => { if (keep.meta && keep.meta[k] != null) meta[k] = clone(keep.meta[k]); });
    else { try { genVariation(meta, mode, length); } catch (e) { console.warn('[lessen] variation', e); } }
    // REPETITION: one Overall setting, by role, for every layer (Keep layers keeps the old)
    if (keepLayers) { if (keep.meta && keep.meta.rp != null) meta.rp = keep.meta.rp; if (keep.meta && keep.meta.rpOwn) meta.rpOwn = clone(keep.meta.rpOwn); }
    else {
      meta.rp = genRestless(mode, length); meta.rpOwn = {};
      try { applyRestless(meta, () => E.getCfg().layers || [], cycleOf(E.getCfg())); } catch (e) { console.warn('[lessen] repetition', e); }
    }
    // read the engine's config AFRESH: the variation added layers (each a getCfg)
    return { cfg: clone(E.getCfg()), meta };
  }

  // ── STATE ────────────────────────────────────────────────────────────────
  let cur = null;          // { cfg, meta, id (bank id or null), name }
  let playing = false, playStartMs = 0, endTimer = null, fadeTimer = null, clockTimer = null;
  let exporting = null;    // { id, cancel() }
  let stopping = null;     // { mode, at, timer } while a Stop fades or finishes (see WHAT STOP DOES)
  let curLeaves = [];      // the playing composite, flattened: one entry per Bloom area
  let loopOn = false;      // 🔁 Loop: a piece with an end comes round again
  // Generate options: keep the current piece's chords / layers (see GENERATE OPTIONS)
  const keepOpt = { prog: false, layers: false };
  try { Object.assign(keepOpt, JSON.parse(localStorage.getItem('lessen.keep') || '{}')); } catch (e) {}
  // Config ▸ Changes (see CHANGES): n 0 = Auto
  let formOpt = { n: 0, order: '', plays: {} };
  try { Object.assign(formOpt, JSON.parse(localStorage.getItem('lessen.form') || '{}')); } catch (e) {}
  delete formOpt.lens;   // the old Lengths line (a chord's `:n` says it now) — never applied unseen
  try { loopOn = localStorage.getItem('lessen.loop') === '1'; } catch (e) {}
  let bank = loadBank();

  function loadBank() { try { const a = JSON.parse(localStorage.getItem(BANK_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function storeBank() {
    try { localStorage.setItem(BANK_KEY, JSON.stringify(bank)); syncSoon(); return true; }
    catch (e) { toast('Could not save — this browser’s storage is full.'); return false; }
  }

  function metaLine(m) {
    if (!m) return '';
    const bits = [m.palette && PALETTES[m.palette] ? PALETTES[m.palette].name : '', m.mood ? m.mood : MODE_LABEL[m.mode], LEN_LABEL[m.length] + (m.durSec && m.length === 'song' ? ' ' + fmtTime(m.durSec) : ''), m.key, m.prog, m.bpm + ' bpm'];
    return bits.filter(Boolean).join(' · ');
  }

  // ── PLAYBACK ─────────────────────────────────────────────────────────────
  // REAL-TIME MUTE. `L.on` only stops NEW notes — the ~1 s the engine has already
  // scheduled would still sound, and an unmute would wait that long for its
  // first note. So while playing every layer stays ON underneath and a mute is
  // the layer's own output gate + reverb send (`_ambGateRamp` / `_ambRevSendRamp`,
  // what Queue mode cuts with), ramped over 20 ms both ways. The piece keeps the
  // truth in its own `L.on`, which is what Save and the next Play read.
  // SOLO rides the same gates: a layer is heard when it is not muted and either
  // nothing is soloed or it is (`L.solo`, Bloom's own field; several may be).
  const gateKey = (id) => 'v2:' + id;
  const brk = { resting: {}, decided: -1, closeAt: {}, out: {}, barAt: null, fillBar: false };   // + `out`: sat out by Sections / not a fill bar   // BREAKS while playing: layer id → the phrase it plays again at
  const improv = { slot: -1, plan: null, now: null, back: 0 };   // CHORDS ▸ IMPROVISE while playing
  const anySolo = () => ((cur && cur.cfg && cur.cfg.layers) || []).some((x) => x.solo);
  // A layer on a BREAK (see BREAKS) is silenced the same way, by the same gates.
  const audible = (L) => L.on !== false && (!anySolo() || !!L.solo) && !brk.resting[L.id] && !brk.out[L.id];
  let gated = {};          // silenced layer id → the chain entry its gate was closed on
  function setGate(L, open, dur, at) {
    const key = gateKey(L.id), now = Number.isFinite(at) ? at : Tone.now();
    try { _ambGateRamp(E, key, open ? 1 : 0, now, dur); } catch (e) {}
    try { _ambRevSendRamp(E, key, open ? _ambRevSendGain(key, L.revSend) : 0, now, dur); } catch (e) {}
    if (open) delete gated[L.id];
    else gated[L.id] = (E.mod && E.mod[key]) || null;
  }
  // A chain built (or rebuilt) after the mute arrives with its gate open — close it.
  // …and the engine's FX sync (`_ambSyncMods` → `_ambApplyLayerFx`, run for EVERY layer
  // whenever any effect is switched, and on its own) re-sets every layer's reverb SEND to
  // its slider, reopening the sends of silenced layers: they were heard in the reverb
  // while muted (2026-12-10, "I hear the other layers in the reverb wet"). The send is
  // tapped BEFORE the gate, so a closed gate does not stop it — close it again.
  function holdMutes() {
    if (!playing || !cur || !cur.cfg) return;
    const now = Tone.now();
    (cur.cfg.layers || []).forEach((L) => {
      if (audible(L)) return;
      const e = E.mod && E.mod[gateKey(L.id)];
      if (!e) return;
      if (gated[L.id] !== e) { setGate(L, false, 0.005); return; }
      if (brk.closeAt[L.id] > now) return;   // a break that has not begun yet — its ramp is scheduled
      let sv = 0; try { sv = e.revSend && e.revSend.gain ? e.revSend.gain.value : 0; } catch (x) {}
      if (sv > 0.001) { try { _ambRevSendRamp(E, gateKey(L.id), 0, now, 0.03); } catch (x) {} }
    });
  }
  // After a Mute or Solo press: open what should sound, close what should not.
  function syncGates(dur) {
    if (!playing || !cur || !cur.cfg) return;
    hearSoon('now');
    (cur.cfg.layers || []).forEach((L) => {
      const want = audible(L), shut = (L.id in gated);
      if (want && shut) setGate(L, true, dur);
      else if (!want && !shut) setGate(L, false, dur);
    });
  }
  // every swung layer swings by the same amount (the median of theirs) — see finishLayers
  function unifySwing(cfg) {
    const sw = (cfg.layers || []).map((L) => +L.swing || 0).filter((v) => v > 50).sort((a, b) => a - b);
    if (sw.length < 2 || sw[0] === sw[sw.length - 1]) return;
    const m = sw[Math.floor(sw.length / 2)];
    (cfg.layers || []).forEach((L) => { if ((+L.swing || 0) > 50) L.swing = m; });
  }
  function load(piece) {
    if (!piece) return;
    if (piece.comp) { loadComposite(piece.comp); return; }
    ensureVibPatches(piece.cfg);
    setTempo(piece.meta.bpm);
    const c = clone(piece.cfg);
    // a motif captured before 2026-12-27 may carry recorded bursts — cleaned once, on the piece too
    (piece.cfg.layers || []).forEach((L) => { if (L.part && L.part.kind === 'recorded' && cleanMotif(L.part)) { const C = (c.layers || []).find((x) => x.id === L.id); if (C) C.part = clone(L.part); } });
    unifySwing(piece.cfg); unifySwing(c);
    if (isVarOff(piece.meta)) varOverlay(c);   // Variation off: every pass as written
    (c.layers || []).forEach((L) => {
      L.on = true; L.solo = false;   // the gates do both, instantly
      if (L.flourish && !L.flourish.walk) L.flourish.walk = 1;   // a burst runs the scale (pieces saved before 2026-12-27 repeated one note)
    });
    setEngineCfg(c);
  }
  // ── SAMPLES LOAD BEFORE THEY PLAY ────────────────────────────────────────
  // A sampled instrument / drum kit is fetched the first time it is used
  // (`ensureSampleLoaded` builds its sampler). Lessen asks for a piece's set as
  // soon as it exists, and Play waits — "loading sounds…" — for any still loading,
  // so the first bars are not silent. Never longer than 10 s.
  function sampleIdsOf(piece) {
    const ids = new Set();
    const scan = (cfg) => ((cfg && cfg.layers) || []).forEach((L) => {
      const t = L.instrument && L.instrument.tone, kit = L.instrument && L.instrument.kit;
      if (typeof t === 'string' && t.indexOf('sample:') === 0) ids.add(t.slice(7));
      if (kit && kit !== 'synth') ids.add(kit);
      if (L.instrument && L.instrument.voice === 'loop' && L.instrument.loopId) ids.add(L.instrument.loopId);   // ◐ a loop layer's recording
      ((L.instrument && L.instrument.laneKits) || []).forEach((k) => { if (k && k !== 'synth') ids.add(k); });   // a drum borrowed from another kit
    });
    if (piece && piece.comp) { try { leavesOf(piece.comp, '', rootPath(entryOf(piece.comp))).forEach((lf) => scan(lf.cfg)); } catch (e) {} } else scan(piece && piece.cfg);
    return [...ids];
  }
  const sampleReady = (id) => { try { const smp = ensureSampleLoaded(id); return !smp || smp.loaded !== false; } catch (e) { return true; } };
  // buffers in so far — a sampler counts as `loaded` only when EVERY buffer is, and
  // the drum kits' CDN refuses some files outright (measured 2026-12-06: every kit
  // had 403s), so "all loaded" can be never. Progress is what Play watches.
  const bufCount = (id) => { try { const m = ensureSampleLoaded(id)._buffers._buffers; return [...m.values()].filter((b) => b.loaded).length; } catch (e) { return 0; } };
  function warmPiece(piece) { sampleIdsOf(piece).forEach((id) => { try { ensureSampleLoaded(id); } catch (e) {} }); }
  let loadingPlay = null;   // { cancelled } while Play waits for samples
  function play(opts) {
    if (!cur || playing) return;
    if (!(opts && opts.ready)) {
      const pending = sampleIdsOf(cur).filter((id) => !sampleReady(id));
      if (pending.length) {
        if (loadingPlay) return;
        const lp = loadingPlay = { cancelled: false, t0: Date.now(), n: -1, moved: Date.now(), ids: pending, opts };
        paint();
        // start when everything is in — or when loading has STALLED (a dead file never
        // arrives: play without it rather than wait) — and never later than 3 s: a
        // press must be ANSWERED (2026-12-13, "nothing is happening when I press
        // play" — the old 10 s cap read as a dead button). A sound still loading
        // comes in when it arrives. The button counts the sounds in, and a second
        // press starts at once (see onPlay).
        const tick = () => {
          if (lp.cancelled) return;
          const n = pending.reduce((t, id) => t + bufCount(id), 0), now = Date.now();
          if (n !== lp.n) { lp.n = n; lp.moved = now; }
          const stalled = now - lp.t0 > 1500 && now - lp.moved > 800;
          if (pending.every(sampleReady) || stalled || now - lp.t0 > 3000) { loadingPlay = null; play(Object.assign({}, opts, { ready: true })); return; }
          paintLoading();
          setTimeout(tick, 100);
        };
        tick();
        return;
      }
    }
    quietGlobals();
    if (cur.comp) syncCompMeta(cur);
    load(cur);
    if (opts && (opts.again || opts.noFadeIn)) { try { E.getCfg().fadeInMs = 0; } catch (e) {} }   // a loop comes round, it does not fade in again; an export fades its own
    // `_ambPlayCfg` reads the playing area from `_playIdx`, which outlives a stop —
    // a single piece after a composite would look up an area that is not there.
    try { E._playIdx = null; } catch (e) {}
    try { if (typeof masterFadeReset === 'function') masterFadeReset(); } catch (e) {}
    if (opts && opts.fadeIn) { try { masterFadeTo(1, 0.45, true); } catch (e) {} }   // a restart inside a dip comes back up (see `smoothly`)
    applyFx(fxOf(cur.comp ? null : cur.meta), { now: true });   // a composite plays clean; its parts' levels are matched
    resetLoud(true); setTrim(cur.comp ? 0 : trimFor(cur.meta), 0.005);
    try { E._v2Verbatim = !cur.comp && isVarOff(cur.meta); } catch (e) {}   // Variation off: every pass as its first
    _ambStartGenerator(E);    // sound first, then the face
    playing = true; playStartMs = performance.now();
    rmapStart();
    gated = {};
    brk.resting = {}; brk.decided = -1; brk.barAt = null; brk.fillBar = false;
    brk.out = cur.comp ? {} : outAt(Tone.now() + 0.05, false);   // the first section's layers; the fill waits for its bar
    resetPasses(); resetSwaps();
    improv.slot = -1; improv.plan = null; improv.now = null; improv.back = 0;
    holdMutes();              // the chains exist now (`_ambSyncMods` builds them before the first voice)
    scheduleEnd(0);
    if (!cur.comp) setShimmer(fxOf(cur.meta).shimmer);   // the reverb exists now
    clockTimer = setInterval(() => {
      holdMutes(); holdTempos(); improvTick(); breaksTick(); secFillTick(); partSwapTick(); passTick(); loudTick(); intensityTick();
      if (!cur.comp && fxOf(cur.meta).shimmer && shimStale()) setShimmer(fxOf(cur.meta).shimmer);
      paintTime();
    }, 250);
    paint();
  }
  // A Song (or a composite) fades out and stops at its length — or, with 🔁 Loop
  // on, comes round again. `doneSec` = how far into the current pass it is
  // (a tempo change or a Loop flip mid-play re-times the rest). An export always
  // records one pass, so it ignores Loop.
  const hasEnd = () => !!(cur && cur.meta.length === 'song' && cur.meta.durSec > 0);
  // WHERE THE MUSIC IS, read from Bloom's own clock — not from the press: the
  // music starts a scheduling lead (~0.3 s) after it, and a composite hands over
  // on Bloom's area boundaries. Composite: the parts already played this pass +
  // the time since the AUDIBLE part began (`_orchBoundaryAt` is when an advance
  // becomes audible; it is set ~0.6 s ahead, so before it the outgoing part is
  // still the one sounding). Null before the first tick has anchored anything.
  function musicPos() {
    if (!playing || !E) return null;
    const now = Tone.now(), sw = E._orchBoundaryAt;
    if (cur && cur.comp && Number.isFinite(E._playIdx)) {
      const durs = curLeaves.map(leafSec);
      const pending = Number.isFinite(sw) && now < sw;
      const idx = pending ? E._orchPrevIdx : E._playIdx;
      if (!(idx >= 0 && idx < durs.length)) return null;
      const start = pending ? sw - durs[idx] : (Number.isFinite(sw) ? sw : E._barGridAnchor);
      if (!Number.isFinite(start)) return null;
      let before = 0; for (let i = 0; i < idx; i++) before += durs[i];
      return Math.max(0, before + (now - start));
    }
    return Number.isFinite(E._barGridAnchor) ? Math.max(0, now - E._barGridAnchor) : null;
  }
  function scheduleEnd(doneSec) {
    clearTimeout(endTimer); clearTimeout(fadeTimer); endTimer = fadeTimer = null;
    if (!hasEnd() || exporting) return;   // an export sets its own length and fades (see EXPORT)
    const d = cur.meta.durSec, left = Math.max(0, d - doneSec);
    // land on the MUSIC's end: when the timer fires early (it was set from the
    // press, the music started a lead later), wait out the difference
    const atEnd = (fn) => {
      const run = () => { const pos = musicPos(); const rem = (pos == null) ? 0 : d - pos; if (rem > 0.02) endTimer = setTimeout(run, rem * 1000); else fn(); };
      endTimer = setTimeout(run, left * 1000);
    };
    if (loopOn && !exporting) {
      // a composite's area sequence wraps by itself, seamlessly — nothing to do
      if (!cur.comp) atEnd(() => { stop({ again: true }); play({ again: true }); });
      return;
    }
    const fade = Math.min(6, d / 4);
    fadeTimer = setTimeout(() => { try { masterFadeOut(fade); } catch (e) {} }, Math.max(0, (left - fade) * 1000));
    atEnd(() => { endTimer = setTimeout(() => stop({ fromEnd: true }), 200); });
  }
  // where in the current pass playback is (a looping composite wraps on its own)
  const passSec = () => {
    let t = musicPos();
    if (t == null) t = Math.max(0, (performance.now() - playStartMs) / 1000 - 0.3);   // before the first tick
    return hasEnd() ? t % cur.meta.durSec : t;
  };
  function onLoop() {
    loopOn = !loopOn;
    try { localStorage.setItem('lessen.loop', loopOn ? '1' : '0'); } catch (e) {}
    if (playing && hasEnd()) {
      // turning Loop on during the end fade brings the music back up
      if (loopOn) { try { masterFadeTo(1, 0.25, false); } catch (e) {} }
      scheduleEnd(passSec());
    }
    paint();
  }
  function stop(opts) {
    hearClear();
    if (stopping) { clearTimeout(stopping.timer); stopping = null; }
    clearTimeout(endTimer); clearTimeout(fadeTimer); clearInterval(clockTimer);
    endTimer = fadeTimer = clockTimer = null;
    if (playing) { try { _ambStopGenerator(E); } catch (e) { console.warn('[lessen] stop', e); } }
    playing = false;
    brk.resting = {}; improv.now = null;
    setTimeout(paintRests, 0);
    // the song end's fade must not leave the next play silent
    setTimeout(() => { if (!playing) { try { masterFadeReset(); } catch (e) {} } }, 1500);
    // only a STOP PRESS cancels an export — the piece reaching its end is the export finishing
    if (exporting && !(opts && (opts.fromEnd || opts.again))) exporting.cancel();
    paint();
  }
  // A CHANGE WHILE PLAYING DIPS THROUGH QUIET (2026-12-10, "transitions when shuffling
  // axes are glitchy"): a swap lands on voices mid-note and chains being rebuilt, and a
  // restart cut the music dead. The master ducks to silence over 120 ms, the change lands
  // at the bottom, and the music comes back up over 450 ms — heard as one move.
  const DIP_DOWN = 0.12, DIP_UP = 0.45;
  let dipT = null;
  function smoothly(fn) {
    if (!playing) { fn(); return; }
    hearSoon('restart');
    try { masterFadeTo(0, DIP_DOWN); } catch (e) {}
    clearTimeout(dipT);
    dipT = setTimeout(() => {
      dipT = null;
      try { fn(); } catch (e) { console.warn('[lessen] change', e); }
      if (playing) { try { masterFadeTo(1, DIP_UP); } catch (e) {} }
    }, DIP_DOWN * 1000 + 20);
  }
  function restartIfPlaying() {
    if (!playing) return;
    smoothly(() => { stop(); play({ fadeIn: true }); });
  }

  // ── UI ───────────────────────────────────────────────────────────────────
  function paint() {
    $('ls-gen').disabled = !E || !!exporting;
    $('ls-play').disabled = !cur;
    $('ls-play').title = '';
    $('ls-play').innerHTML = loadingPlay ? 'Loading sounds…' : stopping ? stopLabel() : playing ? '<span class="ic">■ </span>Stop' : '<span class="ic">▶ </span>Play';
    $('ls-play').classList.toggle('live', playing);
    $('ls-inspect').hidden = !(cur && cur.comp);
    const lp = $('ls-loop'), canLoop = hasEnd();
    lp.disabled = !canLoop;
    lp.classList.toggle('on', loopOn && canLoop);
    lp.setAttribute('aria-pressed', String(loopOn && canLoop));
    lp.title = canLoop ? (loopOn ? 'Looping — plays round again at the end' : 'Play round again at the end instead of stopping')
      : (cur ? 'Endless and Short loop pieces already keep playing' : 'Generate or pick a Piece first');
    paintSaveBtn();
    if (cur && cur.cfg && !cur.comp) { try { paintVarSums(); } catch (e) {} }   // the Variation sections' summaries follow every edit
    if (cur && cur.comp) syncCompMeta(cur);
    if (cur) {
      $('ls-name').innerHTML = esc(cur.name || 'Untitled') + degPill(degreeOf(cur.comp, rootPath(cur))) +
        '<button type="button" class="name-edit" title="Rename" aria-label="Rename this piece">✎</button>';
      $('ls-meta').textContent = metaLine(cur.meta) + (cur.meta.layers.length ? ' — ' + cur.meta.layers.join(', ') : '');
    } else if (E) {
      $('ls-name').textContent = 'Nothing yet';
      $('ls-meta').textContent = bank.length ? 'Press Generate, or pick one of your Pieces below.' : 'Press Generate to make some music.';
    }
    paintFormStrip();
    paintTime();
    paintKeep();
    paintForm();   // Config ▸ Changes shows the open piece's changes
    paintQuick();
    paintTempo();
    paintSpace();
    paintMaster();
    paintProg();
    paintLayers();
    paintVar();
    paintBank();
    paintComp();
  }
  // ── ADVANCED ▸ LAYERS: one toggle per layer; `L.on` is Bloom's own mute ──
  // what a layer plays, by name: a drum layer's KIT (its tone is unused), else its sound
  function soundLabel(L) {
    if (isLoop(L)) return loopLabel(L.instrument.loopId);
    if (isKit(L)) { const kid = (L.instrument && L.instrument.kit) || 'synth'; return (kitList().find((k) => k[0] === kid) || [kid, kid])[1]; }
    const t = L.instrument && L.instrument.tone;
    return isAnalog(t) ? 'Analog' : patchName(t);
  }
  function patchName(tone) {
    tone = baseTone(tone);
    try { const up = (tone && typeof _resolveUserPatch === 'function') ? _resolveUserPatch(tone) : null; if (up && up.name) return up.name; } catch (e) {}
    const o = toneList().find((x) => x.value === tone);
    return o ? o.label : '';
  }
  // ── VIBRATO — a per-layer copy of the patch ───────────────────────────────
  // A patch's vibrato is an LFO routed to pitch in its mod matrix, and patches are
  // SHARED (one registry, `userPatches`). So a layer's own vibrato is a private
  // copy registered under an id that spells the settings — `f-vibra~v6r4.5` =
  // amount 6, 4.5 Hz — stored as the layer's tone. The id is enough to rebuild the
  // copy, which `ensureVibPatches` does before anything plays; the shared patch is
  // never touched. A patch with no pitch route gets one on its spare LFO.
  const VIB_RE = /^user:(.+?)~v(\d+(?:\.\d+)?)r(\d+(?:\.\d+)?)$/;
  function baseTone(t) {
    if (/^analog~/.test(t || '')) return 'analog';
    const m = /^user:(.+?)~v\d/.exec(t || ''); return m ? 'user:' + m[1] : t;
  }
  // ── ANALOG (core kind 16) — this layer's own character in the tone id ────
  // `analog~b0.62k3.1` = brightness .62, resonance 3.1; plain `analog` is the
  // voice's defaults (brightness .55 at the core's resonance, 2.4).
  const AN_DEF = { b: 0.55, k: 2.4 };
  function isAnalog(t) { return t === 'analog' || /^analog~/.test(t || ''); }
  function analogOf(L) {
    const m = /^analog~b([\d.]+)k([\d.]+)$/.exec((L.instrument && L.instrument.tone) || '');
    return m ? { b: +m[1], k: +m[2] } : Object.assign({}, AN_DEF);
  }
  function analogTone(b, k) {
    b = Math.max(0, Math.min(0.99, b)); k = Math.max(0, Math.min(3.9, k));
    return (Math.abs(b - AN_DEF.b) < 0.005 && Math.abs(k - AN_DEF.k) < 0.05) ? 'analog' : 'analog~b' + b.toFixed(2) + 'k' + k.toFixed(1);
  }
  function patchOf(tone) { try { return userPatches.get(String(baseTone(tone)).slice(5)) || null; } catch (e) { return null; } }
  // the patch's own vibrato: { amount, rate, lfo index } — amount 0 when it has none
  function vibOfPatch(pt) {
    const pm = (pt && pt.params) || {}, routes = Array.isArray(pm.modMatrix) ? pm.modMatrix : [];
    const r = routes.find((x) => x && x.dest === 'pitch' && x.amount);
    const li = r ? (r.src === 'lfo2' ? 1 : 0) : 1;
    const lfo = (Array.isArray(pm.lfos) && pm.lfos[li]) || {};
    return { amount: r ? +r.amount : 0, rate: Number.isFinite(lfo.rateHz) ? lfo.rateHz : 5, li };
  }
  function vibOf(L) {
    const t = L && L.instrument && L.instrument.tone, m = VIB_RE.exec(t || '');
    if (m) return { amount: +m[2], rate: +m[3] };
    const v = vibOfPatch(patchOf(t)); return { amount: v.amount, rate: v.rate };
  }
  function ensureVibPatch(tone) {
    const m = VIB_RE.exec(tone || ''); if (!m) return;
    const id = tone.slice(5);
    try { if (userPatches.has(id)) return; } catch (e) { return; }
    const base = userPatches.get(m[1]); if (!base) return;
    const params = clone(base.params), amt = +m[2], rate = +m[3], v = vibOfPatch(base);
    params.modMatrix = (Array.isArray(params.modMatrix) ? params.modMatrix : []).filter((x) => !(x && x.dest === 'pitch'));
    if (amt > 0) {
      const src = v.amount ? (v.li === 1 ? 'lfo2' : 'lfo1') : 'lfo2';
      params.lfos = Array.isArray(params.lfos) ? params.lfos : [{}, {}];
      const li = src === 'lfo2' ? 1 : 0;
      params.lfos[li] = Object.assign({ shape: 'sine' }, params.lfos[li], { on: true, rateHz: rate });
      params.modMatrix.push({ src, dest: 'pitch', amount: amt });
    }
    userPatches.set(id, { id, name: base.name, baseType: base.baseType, params, factory: true, lessenVibrato: true });
  }
  // every layer of a piece (and every part of a composite) — before it plays
  function ensureVibPatches(cfg) { ((cfg && cfg.layers) || []).forEach((L) => ensureVibPatch(L.instrument && L.instrument.tone)); }
  function writeVib(L, amount, rate) {
    const base = baseTone(L.instrument.tone), v = vibOfPatch(patchOf(base));
    const same = Math.abs(amount - v.amount) < 0.01 && Math.abs(rate - v.rate) < 0.01;
    L.instrument = Object.assign({}, L.instrument, { tone: same ? base : base + '~v' + (+amount.toFixed(1)) + 'r' + (+rate.toFixed(1)) });
    ensureVibPatch(L.instrument.tone);
  }

  // ── INSTRUMENT — Bloom's own voice list (`_ambToneOptions`) and kit list ───
  // Both are read when each note is scheduled, so a change is heard from the
  // layer's next note — no rebuild. A patch brings its own envelope, as Generate does.
  let _tones = null;
  // + ANALOG: the new-engine prototype voice (core kind 16), Lessen's own entry —
  // kept out of Bloops' shared lists, which feed seeded random tone draws there
  function toneList() {
    if (!_tones) {
      try { _tones = ((typeof _ambToneOptions === 'function' && _ambToneOptions('')) || []).slice(); } catch (e) { _tones = []; }
      _tones.unshift({ value: 'analog', label: 'Analog (new)' });
    }
    return _tones;
  }
  function isKit(L) { return !!(L && (L.voice === 'kit' || (L.instrument && L.instrument.voice === 'kit'))); }
  // ◐ LOOPS — every `kind: 'loop'` sample the engine knows (the shipped shelves, the
  // Splice loops, your Rec recordings), via 17-ambient's one list. `bpm` null = free.
  function isLoop(L) { return !!(L && L.instrument && L.instrument.voice === 'loop'); }
  function loopList() { try { return (typeof _ambLoopSamples === 'function') ? _ambLoopSamples() : []; } catch (e) { return []; } }
  function freeLoops() { return loopList().filter((x) => !x.bpm); }
  function pickLoop(mode) {
    const all = loopList(); if (!all.length) return '';
    const free = all.filter((x) => !x.bpm), timed = all.filter((x) => x.bpm);
    const pool = mode === 'ambient' ? (free.length ? free : all) : (timed.length ? timed : all);   // Ambient wants a bed; a band wants a beat
    return pick(pool).id;
  }
  function loopLabel(id) {
    const x = loopList().find((l) => l.id === id);
    return x ? x.name + (x.bpm ? ' · ' + x.bpm + ' bpm' : ' · free') : (id ? String(id).split('/').pop().replace(/_/g, ' ') : '— none —');
  }
  function kitList() {
    const out = [['synth', 'Synth kit — generated']];
    try { sampleSamplers.forEach((m, id) => { if (m && m.drumKit) out.push([id, m.name || id]); }); } catch (e) {}
    return out;
  }
  function instOptions(L) {
    const opt = (v, lab, cur) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(lab) + '</option>';
    if (isLoop(L)) {
      const cur = (L.instrument && L.instrument.loopId) || '', ls = loopList();
      const fmt = (x) => x.name + (x.seconds ? ' · ' + (Math.round(x.seconds * 10) / 10) + ' s' : '') + (x.bpm ? ' · ' + x.bpm + ' bpm' : ' · free');
      const mine = (x) => /^imported-/.test(x.id);
      const grp = [['Your recordings', mine], ['Beat loops', (x) => !mine(x) && x.bpm], ['Ambient loops', (x) => !mine(x) && !x.bpm]];
      let h = opt('', '— none —', cur);
      if (cur && !ls.some((x) => x.id === cur)) h += opt(cur, loopLabel(cur), cur);
      grp.forEach(([g, t]) => { const xs = ls.filter(t); if (xs.length) h += '<optgroup label="' + esc(g) + '">' + xs.map((x) => opt(x.id, fmt(x), cur)).join('') + '</optgroup>'; });
      return h;
    }
    if (isKit(L)) {
      const cur = (L.instrument && L.instrument.kit) || 'synth', ks = kitList();
      if (!ks.some((k) => k[0] === cur)) ks.push([cur, cur]);
      return ks.map((k) => opt(k[0], k[1], cur)).join('');
    }
    const cur = baseTone((L.instrument && L.instrument.tone) || ''), all = toneList();
    const groups = [['Lessen sounds', (o) => /^user:f-/.test(o.value)], ['Your sounds', (o) => /^user:/.test(o.value) && !/^user:f-/.test(o.value)],
      ['Synths', (o) => !/^(user|sample):/.test(o.value)], ['Samples', (o) => /^sample:/.test(o.value)]];
    let html = '';
    if (cur && !all.some((o) => o.value === cur)) html += opt(cur, patchName(cur) || cur, cur);
    groups.forEach(([g, test]) => { const xs = all.filter(test); if (xs.length) html += '<optgroup label="' + esc(g) + '">' + xs.map((o) => opt(o.value, o.label || o.value, cur)).join('') + '</optgroup>'; });
    return html;
  }
  function writeInst(L, v) {
    L.instrument = Object.assign({}, L.instrument);
    if (isLoop(L)) { L.instrument.loopId = v; return; }
    if (isKit(L)) { L.instrument.kit = v; return; }
    L.instrument.tone = v;
    try {
      const up = (typeof _resolveUserPatch === 'function') ? _resolveUserPatch(v) : null;
      if (up && up.params) ['attack', 'decay', 'sustain', 'release'].forEach((x) => { if (Number.isFinite(up.params[x])) L.instrument[x] = up.params[x]; });
    } catch (e) {}
  }
  // ── MOTION — how a sustained chord (a drone) moves ───────────────────────
  // A drone is "the chord's tones, one onset per part, ringing" — nothing in it
  // is random, so Flux re-decides it to the same notes, and ringing holds it
  // through every chord change. Follow strikes once per chord (onsets = the part's
  // chord spans, no ring); Drift adds Bloom's per-take chord draws — Roam
  // (a neighbouring root), Variety (colour tones), Spread (±1 octave) — and
  // Fast Flux, so the voicing is re-drawn every pass.
  const MOTION = [
    { id: 'hold', lab: 'Hold', hint: 'one chord, held through the changes' },
    { id: 'follow', lab: 'Follow', hint: 'strikes each chord as the harmony moves' },
    { id: 'drift', lab: 'Drift', hint: 'follows the chords, voicing re-drawn every pass' },
  ];
  function isDrone(L) {
    return !!(L && L.part && L.part.pitch && L.part.pitch.kind === 'chord' && L.part.rhythm && L.part.rhythm.kind === 'pulse' &&
    L.part.shape && L.part.shape.lenRatio === 100);
  }
  function motionOf(L) {
    const r = L.part.rhythm, pt = L.part.pitch;
    if ((r.n | 0) <= 1) return 'hold';
    return ((pt.roam | 0) > 0 || (pt.variety | 0) > 0) ? 'drift' : 'follow';
  }
  function writeMotion(L, id, cfg, unitBars) {
    // strike on the grid that lands on EVERY chord change: the gcd of the chord
    // lengths (in half bars, since a chord may be ½ bar)
    const p = L.part, bpc = Math.max(1, (cfg && cfg.barsPerChord) | 0 || 1);
    const lens = ((cfg && cfg.prog && cfg.prog.chords) || []).map((c) => Math.round((c.bars > 0 ? c.bars : bpc) * 2));
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    // …but never finer than a bar: a ½-bar chord would make the drone stutter on every half bar
    const unit = unitBars > 0 ? unitBars : Math.max(1, (lens.length ? lens.reduce(gcd) : bpc * 2) / 2);
    const spans = Math.max(1, Math.round((p.bars || bpc) / unit));
    p.rhythm = Object.assign({}, p.rhythm, { kind: 'pulse', n: id === 'hold' ? 1 : spans });
    p.pitch = Object.assign({}, p.pitch, id === 'drift' ? { roam: 45, variety: 60, spread: 1 } : { roam: 0, variety: 0, spread: 0 });
    if (id === 'hold') L.ring = 1; else delete L.ring;
    if (id === 'drift') L.chg = Object.assign({}, L.chg, { ev: 1, am: 100 });
  }
  // ── ADVANCED ▸ SPACE — the piece's reverb (`cfg.reverb` {type, size, damp}) ─
  // The engine rebuilds its impulse response when the key changes
  // (`_ambApplyReverb`), so an edit is heard live.
  const SPACE_HINT = { 'pro-hall': 'big and blooming — lows ring longest', 'pro-chamber': 'warm, medium, close', 'pro-room': 'short and natural',
    'pro-plate': 'instant, dense and bright — the classic vocal plate' };
  function paintSpace() {
    const box = $('ls-space-box'), single = !!(cur && cur.cfg && !cur.comp);
    box.hidden = !single; if (!single) return;
    const rv = cur.cfg.reverb || {};
    $('ls-space-type').value = rv.type || 'lush';
    $('ls-space-hint').textContent = SPACE_HINT[rv.type] || 'the original synthesized space';
    $('ls-space-size').value = rv.size | 0; $('ls-space-size-val').textContent = String(rv.size | 0);
    $('ls-space-tone').value = rv.damp | 0; $('ls-space-tone-val').textContent = String(rv.damp | 0);
    const tOpt = $('ls-space-type').selectedOptions[0];
    $('ls-sum-time').textContent = (+cur.meta.bpm || 120) + ' bpm · ' + (tOpt ? tOpt.textContent : 'Lush') + ' ' + (rv.size | 0);
  }
  function applySpace(patch) {
    if (!cur || !cur.cfg) return;
    cur.cfg.reverb = Object.assign({}, cur.cfg.reverb, patch);
    if (playing) { try { const lc = E.getCfg(); lc.reverb = Object.assign({}, lc.reverb, patch); _E = E; _ambApplyReverb(); } catch (e) {} }
    keepSaved(); paint();
  }
  // ── MIX & MASTER — the piece's finish (`meta.fx`) ──────────────────────────
  // {char, warmth, drive, vinyl, glue, mono, pump, shimmer}, absent = FX0 (what
  // every Piece saved before this sounded like, plus Mono bass). The first four drive the master
  // chain Bloops already runs (`globalFx` → applyMasterWarmth / Vinyl / Ott — Warmth
  // is a tilt EQ + saturation, Vinyl wow/flutter + wear, Glue a 3-band upward and
  // downward compressor); the rest are Lessen's own:
  //   • mono   — below 120 Hz the mix is summed to mono (a Linkwitz–Riley split
  //              ahead of the master chain): Stereo spreads the layers, and bass
  //              off-centre is weak on speakers and phones.
  //   • pump   — sidechain-style ducking on every beat for the bed layers, written
  //              as each layer's Chop on quarter notes with the "swell, then cut"
  //              wave AFTER its effects (`tg.pump` marks the ones Pump owns).
  //   • shimmer — an octave-up halo: the shared reverb's output, pitched +12,
  //              filtered and fed back into it, so each pass rises an octave.
  // LOUDNESS: a Piece is measured the first time it plays (RMS at the master bus,
  // ~20 s of music, silences skipped) and every later play is trimmed to one
  // target, so Pieces — and the parts of a composite — sit at the same level.
  // An edit forgets the measurement; the next play measures again.
  const FX0 = { char: 'clean', warmth: 0, drive: 0, vinyl: 0, glue: 0, mono: true, pump: 'off', shimmer: 0, intensity: 'flat' };
  const MASTER_CHAR = {
    clean: { lab: 'Clean', warmth: 0, drive: 0, vinyl: 0, glue: 0, hint: 'nothing added — the layers as they are' },
    warm: { lab: 'Warm', warmth: 40, drive: 18, vinyl: 0, glue: 0, hint: 'rounder lows, softer highs, a touch of saturation' },
    lofi: { lab: 'Lo-fi', warmth: 55, drive: 30, vinyl: 45, glue: 0, hint: 'worn tape and vinyl — wobble, dull highs, grit' },
    glue: { lab: 'Glue', warmth: 18, drive: 12, vinyl: 0, glue: 40, hint: 'compressed together, dense and even — modern electronic' },
  };
  const PUMP = { off: 0, subtle: 30, pump: 55 };
  const PUMP_HINT = { off: 'no ducking', subtle: 'the bed dips gently on every beat', pump: 'the bed breathes hard on every beat — dance-music pumping' };
  const PUMP_ROLES = ['bass', 'chords', 'drone', 'ambience', 'pulse'];
  // EQ carve by role, [low, mid, high] dB on the layer's 3-band EQ — each layer
  // gives up the range another one owns, so they stop masking each other
  const CARVE = { bass: [1, -2, -3], beat: [0, 0, 1], drone: [-3, -2, -2], chords: [-6, -1, -1], ambience: [-9, -2, 1],
    melody: [-4, 0, 2], line: [-4, 0, 1], arp: [-6, 0, 2], pulse: [-4, -1, 1] };
  const LOUD_TARGET = -21, LOUD_MIN_TICKS = 80;   // dBFS RMS at the master bus; ~20 s of 250 ms ticks
  const roleName = (L) => String((L && L.name) || '').split(' ')[0].toLowerCase();
  const clamp100 = (v) => Math.max(0, Math.min(100, Math.round(v)));
  function fxOf(m) { return Object.assign({}, FX0, m && m.fx); }

  // generation: the finish a palette / mode leans to
  function genFx(pal, mode, mood, layers, notChar) {
    const G = GENRES[mode];
    let ch = (G && G.char) || { acoustic: 'warm', lofi: 'lofi', orchestral: 'clean', electronic: 'glue', world: 'warm' }[pal] || 'clean';
    if (notChar && ch === notChar) ch = pick(Object.keys(MASTER_CHAR).filter((k) => k !== notChar));
    const C = MASTER_CHAR[ch], fx = Object.assign({}, FX0, { char: ch });
    ['warmth', 'drive', 'vinyl', 'glue'].forEach((k) => { fx[k] = C[k] ? clamp100(C[k] * rand(0.8, 1.2)) : 0; });
    const beat = (layers || []).some(isKit);
    fx.pump = (mode === 'ambient' || !beat) ? 'off'
      : pal === 'electronic' ? pick(['pump', 'pump', 'subtle', 'off']) : pal === 'lofi' ? pick(['subtle', 'off']) : 'off';
    fx.shimmer = mode === 'ambient' ? (Math.random() < 0.7 ? irand(25, 55) : 0) : (mood === 'Dreamy' && Math.random() < 0.5 ? irand(20, 40) : 0);
    if (G) { if (G.pump && beat) fx.pump = G.pump; if (G.shimmer) fx.shimmer = irand(G.shimmer[0], G.shimmer[1]); }
    return fx;
  }
  // generation: per-layer finish — EQ carve, tape echoes, grain clouds (Ambient)
  function finishLayers(layers, pal, mode, mood, cycBars) {
    const dyn = {}, base = dynBase(mode, mood);
    repOut = {}; polyOut = {};
    // ONE SWING FOR THE BAND: drawn per layer (56, 58, 60, 56 …) every off-beat landed at
    // a slightly different moment on each layer — heard as layers out of sync (2026-12-27)
    const G = GENRES[mode];
    const sw = isJazz(mode) ? irand(52, 64) : (G && G.swing) ? irand(G.swing[0], G.swing[1]) : 0;
    layers.forEach((L) => {
      tightenLayer(L);
      phraseLayer(L, mode);
      if (sw) swingLayer(L, sw);
      // now and then an arp or pulse plays across the bar (not Jazz, Ambient or a Short loop)
      const rk = roleName(L);
      if (!isJazz(mode) && mode !== 'ambient' && ['arp', 'pulse'].includes(rk) && polyOk(L) && Math.random() < ((GENRES[mode] && GENRES[mode].poly) || 0.15)) {
        const id = pick(['t3', 't3', 'm3', 't5', 'm5']); polyOut[L.id] = { id, orig: polySnap(L) }; writePoly(L, id);
      }
    });
    layers.forEach((L) => {
      dyn[L.id] = Math.max(0, Math.min(100, 5 * Math.round((base + irand(-10, 10)) / 5)));
      writeDyn(L, dyn[L.id]);
      // REPETITION by role: an arp is a figure, a melody says something and comes back to it
      const rk = roleName(L);
      if (DEV_ROLES.includes(rk) && L.part && L.part.kind === 'live') {
        const v = rk === 'arp' ? irand(5, 35) : rk === 'line' ? irand(25, 65) : irand(30, 75);
        try { writeRep(L, v, cycBars || 8); repOut[L.id] = v; } catch (e) {}   // (no getCfg here: it would orphan `layers`)
      }
      const k = roleName(L), cv = CARVE[k];
      if (cv) L.eq = Object.assign({}, L.eq, { low: cv[0] + irand(-1, 1), mid: cv[1], high: cv[2] });
      const tapey = pal === 'lofi' || mode === 'ambient' || !!(GENRES[mode] && GENRES[mode].tape);
      if (['melody', 'line', 'arp'].includes(k) && Math.random() < (tapey ? 0.45 : 0.15)) writeTapeEcho(L);
      if (k === 'ambience' && mode === 'ambient' && Math.random() < 0.5) {
        L.glitch = Object.assign({}, L.glitch, { mix: irand(20, 35), mode: 'grain', sizeMs: irand(180, 420), rate: irand(12, 28), jitter: irand(60, 90), pitch: pick([0, 0, 0, 5, 7]) });
      }
    });
    return dyn;
  }
  // ── BASS FIGURES — what the bass plays ─────────────────────────────────────
  // Bloom's Bass door is ONE recipe (four roots a bar), so every generated bass
  // played the same thing in a different voice. A figure is drawn instead: the
  // rhythm (per bar — the door's `fill`), what it picks from the chord, and how
  // long the notes hold. Ambient keeps to the slow ones.
  const BASS_FIGS = {
    roots: { lab: 'quarter-note roots', rhythm: { kind: 'euclid', steps: 16, pulses: 4, rotate: 0 }, pitch: { kind: 'fixed', degree: 1 }, len: 70 },
    eighths: { lab: 'driving eighths', rhythm: { kind: 'euclid', steps: 8, pulses: 8, rotate: 0 }, pitch: { kind: 'fixed', degree: 1 }, len: 55 },
    tresillo: { lab: 'tresillo (3-3-2)', rhythm: { kind: 'euclid', steps: 8, pulses: 3, rotate: 0 }, pitch: { kind: 'fixed', degree: 1 }, len: 80 },
    push: { lab: 'syncopated', rhythm: { kind: 'euclid', steps: 16, pulses: 5, rotate: 2 }, pitch: { kind: 'fixed', degree: 1 }, len: 65 },
    halves: { lab: 'half notes', rhythm: { kind: 'euclid', steps: 4, pulses: 2, rotate: 0 }, pitch: { kind: 'fixed', degree: 1 }, len: 95 },
    whole: { lab: 'one long note a bar', rhythm: { kind: 'euclid', steps: 4, pulses: 1, rotate: 0 }, pitch: { kind: 'fixed', degree: 1 }, len: 100 },
    chordtones: { lab: 'through the chord', rhythm: { kind: 'euclid', steps: 8, pulses: 5, rotate: 0 }, pitch: { kind: 'series', dir: 'up', octaves: 1, degree: 1 }, len: 70 },
    walk: { lab: 'walking line', rhythm: { kind: 'euclid', steps: 4, pulses: 4, rotate: 0 }, pitch: { kind: 'walk', voices: 1, degree: 1, span: 1, home: 'center', dir: 'up' }, len: 90 },
  };
  // which figure a bass is playing now (null = edited away from all of them)
  function bassFigOf(L) {
    const r = (L.part && L.part.rhythm) || {}, pt = (L.part && L.part.pitch) || {};
    return Object.keys(BASS_FIGS).find((k) => { const F = BASS_FIGS[k]; return F.rhythm.steps === r.steps && F.rhythm.pulses === r.pulses && F.pitch.kind === pt.kind; }) || null;
  }
  function writeBassFigure(L, mode, notId) {
    const pool = GENRES[mode] && GENRES[mode].bass ? GENRES[mode].bass : mode === 'ambient' ? ['whole', 'halves', 'halves', 'roots', 'tresillo']
      : mode === 'backup' ? ['roots', 'eighths', 'tresillo', 'push', 'halves', 'chordtones', 'walk']
        : ['roots', 'roots', 'eighths', 'tresillo', 'push', 'halves', 'chordtones', 'walk'];
    const opts = pool.filter((k) => k !== notId);
    const id = pick(opts.length ? opts : pool);
    applyBassFigure(L, id, irand(1, 3));
    return id;
  }
  // one figure onto a layer; `rot` = where a syncopated one's push falls
  function applyBassFigure(L, id, rot) {
    const F = BASS_FIGS[id], p = L.part; if (!F || !p) return;
    p.rhythm = clone(F.rhythm);
    if (F.rhythm.rotate && F.rhythm.steps > F.rhythm.pulses) p.rhythm.rotate = rot || F.rhythm.rotate;
    // KEEP THE FIGURE WHERE IT IS WRITTEN: Bloom's Flux turns a euclid by a seeded
    // amount on every take (`rhyShift`, 18-layer-v2) — even when the rhythm is not a
    // stage it changes — unless the pattern carries its own Vary. A token 1 (a hit
    // added or dropped well under 1% of the time) is that exemption; without it the
    // bass sat an eighth or a sixteenth off the beat, or played half notes on 2 and 4.
    p.rhythm.vary = 1;
    p.pitch = clone(F.pitch);
    p.shape = Object.assign({}, p.shape, { lenRatio: F.len });
    if (id !== 'push') onTheOne(L);   // a syncopated figure is off the beat on purpose; the rest start on it
  }
  // ON THE ONE (2026-12-27, "why is the generated bass always 1/8 note forward off beat"):
  // the engine's euclid places an uneven figure from where its algorithm starts, not
  // from the downbeat — 3 in 8 played eighths 2·4·7 (not the tresillo's 0·3·6) and
  // 5 in 8 had no note on beat 1, so the bass sat off the beat. Asked of the engine
  // itself (`V2.notesFor` over one bar, no rests or ghosts), the pattern is turned
  // until its first note lands on the one.
  function onTheOne(L) {
    const r = L && L.part && L.part.rhythm; if (!r || r.kind !== 'euclid') return;
    let cfg; try { cfg = E.getCfg(); } catch (e) { return; }
    const bq = (() => { try { return _ambBarQ() || 4; } catch (e) { return 4; } })();
    const bar = bq * 60 / Math.max(20, +cfg.bpm || 120), bars = Math.max(1, +L.part.bars || 1);
    const firstAt = () => {
      const t = clone(L); delete t.restProb; delete t.ghosts; delete t.humanize; delete t.swing;
      let ns = []; try { ns = _v2.notesFor(t, { E, cfg, key: 'v2:' + t.id, cycleStart: 0, cycleSec: bars * bar }) || []; } catch (e) { return null; }
      const first = ns.filter((n) => n && !n.ghost && Number.isFinite(n.at)).reduce((m, n) => Math.min(m, n.at % bar), Infinity);
      return Number.isFinite(first) ? first : null;
    };
    const st = Math.max(1, r.steps | 0);
    for (let k = 0; k < st; k++) {
      const f = firstAt(); if (f == null || f < 0.01 || bar - f < 0.01) return;   // on the one (or nothing to ask)
      r.rotate = (((r.rotate | 0) + 1) % st);
    }
  }
  // ── DYNAMICS — how unevenly a layer's notes land (`meta.dyn` {layer id: 0–100}) ──
  // One number per layer, written onto the engine's own per-note knobs by role:
  // Accent (some notes louder, some softer), Vel var (a little difference on
  // every note), Ghosts (very quiet in-between notes) and 𝄐 Metric (the
  // downbeat strongest, off-beats lighter — `metricStage` in 18-layer-v2). Drums
  // and bass lean on the beat; pads and drones stay nearly even.
  const DYN_ROLE = {
    beat: { a: 1, v: 0.8, g: 1, m: 0.9 }, bass: { a: 0.7, v: 0.6, g: 0.5, m: 0.8 }, pulse: { a: 0.8, v: 0.6, g: 0.4, m: 0.9 },
    arp: { a: 0.6, v: 0.7, g: 0.2, m: 0.7 }, line: { a: 0.6, v: 0.8, g: 0.3, m: 0.6 }, melody: { a: 0.5, v: 0.8, g: 0, m: 0.5 },
    chords: { a: 0.4, v: 0.5, g: 0, m: 0.6 }, drone: { a: 0, v: 0.2, g: 0, m: 0 }, ambience: { a: 0.2, v: 0.6, g: 0, m: 0.2 },
  };
  function dynBase(mode, mood) {
    if (mode === 'ambient') return 25;
    return ({ Calm: 30, Dreamy: 30, Driving: 70, Dark: 50, Bright: 55 })[mood] || (mode === 'backup' ? 45 : 50);
  }
  // a layer's Dynamics: what was set, else read back off its Accent (Pieces made before this)
  function dynOf(L) {
    const m = cur && cur.meta && cur.meta.dyn;
    if (m && Number.isFinite(m[L.id])) return m[L.id];
    const f = DYN_ROLE[roleName(L)] || { a: 0.5 };
    return f.a > 0 ? Math.max(0, Math.min(100, 5 * Math.round(((L.accent | 0) / (0.5 * f.a)) / 5))) : 0;
  }
  function writeDyn(L, d) {
    const f = DYN_ROLE[roleName(L)] || { a: 0.5, v: 0.6, g: 0, m: 0.5 };
    L.accent = Math.round(d * 0.5 * f.a);
    L.velVar = Math.round(d * 0.45 * f.v);
    L.ghosts = Math.round(d * 0.4 * f.g);
    L.metric = Math.round(d * f.m);
  }
  // ── INTENSITY — the piece's shape over time (`meta.fx.intensity`) ───────────
  // Flat / Gentle / Dramatic. Three things multiply, read off Bloom's clock each
  // tick and ramped (every 250 ms, ending 300 ms ahead — never a step) onto each
  // layer's spare gain stage (`ugGate`, the unit gate Lessen never uses):
  //   • phrase swells — each layer rises a little through a 4-bar phrase (8 in
  //     Ambient) and settles at the line; the lines more, the beat less;
  //   • section contrast — with Changes, B sits above A, C below, D above;
  //   • the arc — a Song starts softer, peaks about two-thirds in and eases into
  //     its end; an Endless piece breathes over 64 bars.
  // Capped so the loudest moment is never more than ~1.5 dB over the written
  // level (the limiter is not a mixing tool).
  const INT_AMT = { flat: 0, gentle: 1, dramatic: 2.2 };
  const INT_HINT = { flat: 'every layer stays at its level', gentle: 'phrases swell a little; a Song builds and eases off',
    dramatic: 'big swells, sections that contrast, a Song with a real build' };
  const SWELL_ROLE = { melody: 1.3, line: 1.3, arp: 1.2, chords: 1, ambience: 1, drone: 0.8, bass: 0.6, pulse: 0.7, beat: 0.5 };
  function genIntensity(mode, length, mood) {
    if (length === 'loop') return 'flat';
    if (mode === 'ambient' || mood === 'Calm') return 'gentle';
    if (mood === 'Driving' || mood === 'Dark') return pick(['gentle', 'dramatic']);
    return length === 'song' ? pick(['gentle', 'dramatic']) : 'gentle';
  }
  const SEC_LIFT = { A: 0, B: 0.05, C: -0.04, D: 0.03 };
  function intensityAt(L, pos, slotLetter, amt) {
    const bq = (() => { try { return _ambBarQ() || 4; } catch (e) { return 4; } })();
    const barSec = bq * 60 / Math.max(20, +cur.meta.bpm || 120), bars = pos / barSec;
    const P = cur.meta.mode === 'ambient' ? 8 : 4, x = (bars % P) / P;
    const swell = 0.035 * amt * (SWELL_ROLE[roleName(L)] || 1) * (0.5 - 0.5 * Math.cos(2 * Math.PI * x));
    const sec = slotLetter ? (SEC_LIFT[slotLetter] || 0) * amt : 0;
    let arc = 0;
    if (cur.meta.length === 'song' && cur.meta.durSec > 0) {
      const p = Math.max(0, Math.min(1, pos / cur.meta.durSec));
      arc = p < 0.66 ? -0.07 * amt * (1 - p / 0.66) : -0.05 * amt * ((p - 0.66) / 0.34);
    } else arc = 0.025 * amt * Math.sin(2 * Math.PI * bars / 64);
    return Math.max(0.6, Math.min(1.18, 1 + swell + sec + arc));
  }
  function slotLetterAt(atSec) {
    const f = cur.meta.form; if (!f || !f.lens || f.order.length < 2) return null;
    const seq = []; f.order.split('').forEach((L) => { for (let k = 0; k < (f.plays[L] || 1); k++) for (let i = 0; i < (f.lens[L] || 0); i++) seq.push(L); });
    try { const st = _ambProgStepAt(E, atSec), n = seq.length; return n ? seq[((st % n) + n) % n] : null; } catch (e) { return null; }
  }
  const intOn = {};   // layer id → its ugGate has been moved (so a Flat piece puts it back once)
  function intensityTick() {
    if (!playing || !cur || cur.comp || !cur.cfg) return;
    const amt = varOff() ? 0 : (INT_AMT[fxOf(cur.meta).intensity] || 0);   // off: the swells come back to level
    const pos0 = musicPos(); if (pos0 == null) return;
    const now = Tone.now(), ahead = 0.3, letter = amt ? slotLetterAt(now + ahead) : null;
    (cur.cfg.layers || []).forEach((L) => {
      const e = E.mod && E.mod[gateKey(L.id)], g = e && e.ugGate && e.ugGate.gain; if (!g) return;
      if (!amt) { if (intOn[L.id]) { delete intOn[L.id]; try { const v = g.value; g.cancelScheduledValues(now); g.setValueAtTime(v, now); g.linearRampToValueAtTime(1, now + 0.5); } catch (x) {} } return; }
      const target = intensityAt(L, pos0 + ahead, letter, amt);
      try { const v = g.value; g.cancelScheduledValues(now); g.setValueAtTime(v, now); g.linearRampToValueAtTime(target, now + ahead); intOn[L.id] = 1; } catch (x) {}
    });
  }
  // a tape-style echo: synced repeats, each darker and a little dirtier
  function writeTapeEcho(L) {
    L.delay = Object.assign({}, L.delay, { mix: irand(14, 26), sync: pick(['1/8.', '1/4', '1/8']), feedback: irand(30, 48),
      fxDamp: irand(45, 70), fxDrive: irand(15, 35), spread: irand(20, 50) });
  }
  function writePump(L, kind) {
    const d = PUMP[kind] || 0;
    if (d > 0 && PUMP_ROLES.includes(roleName(L)) && !isKit(L)) {
      L.tg = Object.assign({}, L.tg, { on: 1, gen: 0, steps: 4, pattern: [1, 1, 1, 1], shape: 'ramp', pos: 'post', depth: d, edge: 12, pump: 1 });
      delete L.tg.width; delete L.tg.span;
    } else if (L.tg && L.tg.pump) {
      L.tg = Object.assign({}, L.tg, { on: 0 }); delete L.tg.pump;
    }
  }

  // the bass-mono split + loudness trim + meter, spliced ONCE between masterBus
  // and the master chain's first stage (Lessen only — Bloops' chain is untouched)
  const mono = { built: false, dry: null, wet: null, trim: null, an: null, buf: null, on: null };
  function buildMono() {
    if (mono.built) return true;
    try {
      if (typeof masterBus === 'undefined' || typeof masterDCBlock === 'undefined') return false;
      const lr4 = (type) => new Tone.Filter({ type, frequency: 120, rolloff: -24, Q: 0.7071 });
      const split = new Tone.Split(2), merge = new Tone.Merge(2), lowSum = new Tone.Gain(0.5), lp = lr4('lowpass'), hpL = lr4('highpass'), hpR = lr4('highpass');
      mono.dry = new Tone.Gain(1); mono.wet = new Tone.Gain(0); mono.trim = new Tone.Gain(1);
      masterBus.disconnect(masterDCBlock);
      masterBus.connect(mono.dry); masterBus.connect(split);
      split.connect(lowSum, 0, 0); split.connect(lowSum, 1, 0); lowSum.connect(lp);
      lp.connect(merge, 0, 0); lp.connect(merge, 0, 1);
      split.connect(hpL, 0, 0); split.connect(hpR, 1, 0); hpL.connect(merge, 0, 0); hpR.connect(merge, 0, 1);
      merge.connect(mono.wet); mono.dry.connect(mono.trim); mono.wet.connect(mono.trim); mono.trim.connect(masterDCBlock);
      const raw = Tone.getContext().rawContext;
      mono.an = raw.createAnalyser(); mono.an.fftSize = 2048; mono.buf = new Float32Array(2048);
      Tone.connect(masterBus, mono.an);   // measured BEFORE the trim: the piece's own level
      mono.built = true;
    } catch (e) { console.warn('[lessen] bass mono', e); return false; }
    return true;
  }
  function setMono(on, now) {
    hearSoon('now');
    if (!buildMono() || mono.on === on) return;
    mono.on = on;
    const d = now ? 0.005 : 0.08;   // a crossfade, so a switch while playing does not click
    try { mono.dry.gain.rampTo(on ? 0 : 1, d); mono.wet.gain.rampTo(on ? 1 : 0, d); } catch (e) {}
  }
  // loudness: what this Piece (or the composite part now sounding) measured, as a trim
  const loud = { sum: 0, n: 0, key: null };
  function resetLoud(all) { loud.sum = 0; loud.n = 0; if (all) loud.key = null; }
  function trimFor(m) { return m && Number.isFinite(m.loud) ? Math.max(-8, Math.min(4, LOUD_TARGET - m.loud)) : 0; }
  function setTrim(db, dur) { if (!buildMono()) return; try { mono.trim.gain.rampTo(Math.pow(10, db / 20), dur); } catch (e) {} }
  function loudTick() {
    if (!playing || !cur || !mono.an) return;
    if (cur.comp) {   // a composite: each part at its own Piece's trim, as it comes round
      const lf = curLeaves[E._playIdx], b = lf && bank.find((x) => x.id === lf.key);
      const k = lf ? lf.key + ':' + E._playIdx : null;
      if (k !== loud.key) { loud.key = k; setTrim(trimFor(b && b.meta), 1.2); }
      return;
    }
    if (Number.isFinite(cur.meta.loud) || exporting) return;
    try { mono.an.getFloatTimeDomainData(mono.buf); } catch (e) { return; }
    let s = 0; for (let i = 0; i < mono.buf.length; i++) s += mono.buf[i] * mono.buf[i];
    const ms = s / mono.buf.length;
    if (ms < 1e-7) return;   // a rest or a break, not the piece's level
    loud.sum += ms; loud.n++;
    if (loud.n < LOUD_MIN_TICKS) return;
    cur.meta.loud = Math.round(10 * Math.log10(loud.sum / loud.n) * 10) / 10;
    const b = cur.id && bank.find((x) => x.id === cur.id);
    if (b && !cur.dirty) { b.meta.loud = cur.meta.loud; storeBank(); }   // the saved Piece learns its level too
    setTrim(trimFor(cur.meta), 3);
    paintMaster();
  }
  // shimmer: built on the reverb the engine has now, rebuilt if that one goes
  const shim = { rev: null, nodes: null, g: null };
  function shimStale() { return shim.rev !== (E && E.reverb); }
  function setShimmer(amt) {
    hearSoon('now');
    const rev = E && E.reverb;
    if (!(amt > 0)) {
      if (shim.g) { try { shim.g.gain.rampTo(0, 0.2); } catch (e) {} const n = shim.nodes; shim.rev = shim.nodes = shim.g = null; setTimeout(() => (n || []).forEach((x) => { try { x.dispose(); } catch (e) {} }), 500); }
      return;
    }
    if (!rev) return;
    if (shim.rev !== rev) {
      if (shim.nodes) shim.nodes.forEach((x) => { try { x.dispose(); } catch (e) {} });
      try {
        const ps = new Tone.PitchShift({ pitch: 12, windowSize: 0.1, wet: 1 });
        const hp = new Tone.Filter({ type: 'highpass', frequency: 500 }), lp = new Tone.Filter({ type: 'lowpass', frequency: 7000 });
        const g = new Tone.Gain(0);
        rev.connect(ps); ps.connect(hp); hp.connect(lp); lp.connect(g); g.connect(rev);   // the loop: reverb → +12 → back in
        Object.assign(shim, { rev, nodes: [ps, hp, lp, g], g });
      } catch (e) { console.warn('[lessen] shimmer', e); return; }
    }
    try { shim.g.gain.rampTo(Math.min(0.45, amt / 100 * 0.45), 0.3); } catch (e) {}   // < 0.5 round the loop, so it always dies away
  }
  // the whole finish, onto the master (and the bed layers' Pump onto `layersOf`)
  function applyFx(fx, opts) {
    hearSoon('now');
    try {
      globalFx.warmthOn = fx.warmth > 0 || fx.drive > 0; globalFx.warmth = fx.warmth; globalFx.warmthDrive = fx.drive; globalFx.warmthCut = 16000;
      globalFx.vinylOn = fx.vinyl > 0; globalFx.vinylAmount = fx.vinyl; globalFx.vinylAge = Math.round(fx.vinyl * 0.9); globalFx.vinylHiss = Math.round(fx.vinyl * 0.6);
      globalFx.ottOn = fx.glue > 0; globalFx.ottDepth = fx.glue || 35;
    } catch (e) {}
    try { applyMasterWarmth(); } catch (e) {}
    try { applyMasterVinyl(); } catch (e) {}
    try { applyMasterOtt(); } catch (e) {}
    setMono(fx.mono !== false, opts && opts.now);
    if (playing) setShimmer(fx.shimmer);
  }
  // ── ADVANCED ▸ PIECE ▸ MIX & MASTER ────────────────────────────────────────
  function paintMaster() {
    const box = $('ls-master-box'), single = !!(cur && cur.cfg && !cur.comp);
    box.hidden = !single; if (!single) return;
    const fx = fxOf(cur.meta), C = MASTER_CHAR[fx.char];
    const seg = (host, list, val, attr) => { $(host).innerHTML = list.map(([id, lab]) => '<button type="button" class="' + (id === val ? 'sel' : '') + '" data-' + attr + '="' + id + '" role="radio" aria-checked="' + (id === val) + '">' + lab + '</button>').join(''); };
    seg('ls-m-char', Object.keys(MASTER_CHAR).map((k) => [k, MASTER_CHAR[k].lab]), fx.char, 'mc');
    $('ls-m-char-hint').textContent = C ? C.hint : 'your own mix of the four below';
    ['warmth', 'drive', 'vinyl', 'glue', 'shimmer'].forEach((k) => { $('ls-m-' + k).value = fx[k]; $('ls-m-' + k + '-val').textContent = String(fx[k]); });
    seg('ls-m-pump', [['off', 'Off'], ['subtle', 'Subtle'], ['pump', 'Pump']], fx.pump, 'mp');
    $('ls-m-pump-hint').textContent = PUMP_HINT[fx.pump] + (fx.pump !== 'off' ? ' — bass, chords, drone, pulse and ambience (each layer’s Chop)' : '');
    seg('ls-m-mono', [['mono', 'Mono bass'], ['stereo', 'Stereo']], fx.mono !== false ? 'mono' : 'stereo', 'mm');
    const it = fx.intensity || 'flat';
    seg('ls-m-int', [['flat', 'Flat'], ['gentle', 'Gentle'], ['dramatic', 'Dramatic']], it, 'mi');
    $('ls-m-int-hint').textContent = INT_HINT[it];
    const m = cur.meta;
    $('ls-m-loud').textContent = Number.isFinite(m.loud)
      ? 'measured ' + m.loud.toFixed(1) + ' dB — played ' + (trimFor(m) >= 0 ? '+' : '') + trimFor(m).toFixed(1) + ' dB to match your other Pieces'
      : 'measured the first ~20 s it plays, then every Piece plays at the same level';
    $('ls-sum-master').textContent = (C ? C.lab : 'Custom') + (fx.pump !== 'off' ? ' · ' + (fx.pump === 'pump' ? 'pumping' : 'subtle pump') : '') +
      (fx.shimmer ? ' · shimmer' : '') + (fx.mono === false ? ' · stereo bass' : '');
  }
  function editFx(patch, layersToo) {
    if (!cur || !cur.cfg || cur.comp) return;
    cur.meta.fx = Object.assign(fxOf(cur.meta), patch);
    if (layersToo) eachLayerBoth((L) => writePump(L, cur.meta.fx.pump));
    applyFx(cur.meta.fx);
    keepSaved(); paintMaster();
    if (layersToo) paintEditor();
  }
  function quickMaster() {
    const fx = genFx(PALETTES[cur.meta.palette] ? cur.meta.palette : 'electronic', cur.meta.mode, cur.meta.mood, cur.cfg.layers, fxOf(cur.meta).char);
    fx.intensity = fxOf(cur.meta).intensity;   // the shape over time is not part of the finish's dice
    cur.meta.fx = fx;
    eachLayerBoth((L) => writePump(L, fx.pump));
    applyFx(fx);
    return 'Master → ' + MASTER_CHAR[fx.char].lab + (fx.pump !== 'off' ? ', ' + fx.pump + ' pump' : '') + (fx.shimmer ? ', shimmer ' + fx.shimmer : '');
  }


  // ── QUICK EDIT — re-roll ONE axis, keep everything else ──────────────────
  // Each writes the piece and, while playing, the sounding copy (what the engine
  // reads live); Notes is a new seed, heard from a restart. Every one marks the
  // piece ● edited (keepSaved), so it can be kept as a new version or discarded.
  const roleOf = (L) => { const k = String(L.name || '').split(' ')[0].toLowerCase(); return STYLE[k] ? k : null; };
  const palOf = () => (cur.meta && PALETTES[cur.meta.palette]) ? cur.meta.palette : 'electronic';
  // every layer, on the piece and the sounding copy
  function eachLayerBoth(fn) {
    (cur.cfg.layers || []).forEach((L) => fn(L));
    if (playing) { try { (E.getCfg().layers || []).forEach((L) => fn(L)); } catch (e) {} }
  }
  function quickInstruments() {
    const P = PALETTES[palOf()], picks = {};
    (cur.cfg.layers || []).forEach((L) => {
      const k = roleOf(L), R = k && STYLE[k]; if (!R || isKit(L)) return;
      const ppool = P.pools && P.pools[k], pool = ppool ? (P.mix ? (R.pool || []).concat(ppool) : ppool) : R.pool;
      if (!pool || !pool.length) return;
      // something DIFFERENT from what it plays now, when the pool allows
      const now = L.instrument && L.instrument.tone;
      let pk = null;
      for (let t = 0; t < 6; t++) {
        pk = pickPatch(pool, cur.meta.mode);
        const tone = pk.slice(0, 2) === 's:' ? 'sample:' + pk.slice(2) : (pk === '@analog' ? 'analog' : 'user:' + pk);
        if (baseTone(now) !== tone) break;
      }
      const inst = {};
      if (pk.slice(0, 2) === 's:') { const e = sampleEnv(pk.slice(2), k); Object.assign(inst, { tone: 'sample:' + pk.slice(2), attack: e[0], decay: e[1], sustain: e[2], release: e[3] }); }
      else if (pk === '@analog') { const e = R.an.env; Object.assign(inst, { tone: analogTone(rand(R.an.b[0], R.an.b[1]), rand(R.an.k[0], R.an.k[1])), attack: e[0], decay: e[1], sustain: e[2], release: e[3] }); }
      else {
        inst.tone = 'user:' + pk;
        try { const up = _resolveUserPatch(inst.tone); if (up && up.params) ['attack', 'decay', 'sustain', 'release'].forEach((x) => { if (Number.isFinite(up.params[x])) inst[x] = up.params[x]; }); } catch (e) {}
      }
      picks[L.id] = inst;
    });
    vibDrawn = false;
    eachLayerBoth((L) => { if (picks[L.id]) L.instrument = Object.assign({}, L.instrument, picks[L.id]); });
    ensureVibPatches(cur.cfg); warmPiece(cur);
    return Object.keys(picks).length ? 'New instruments — notes, chords and effects kept' : null;
  }
  function quickDrums() {
    const P = PALETTES[palOf()], kits = (P.kits || []).slice();
    const beat = (cur.cfg.layers || []).filter(isKit); if (!beat.length || !kits.length) return null;
    const pickK = (now) => { const o = kits.filter((x) => x !== now); return pick(o.length ? o : kits); };
    const chosen = {}; beat.forEach((L) => { chosen[L.id] = pickK(L.instrument && L.instrument.kit); });
    // the Fill plays the beat's kit (it is the same drummer)
    const fid = cur.meta.fillId, main = beat.find((L) => String(L.id) !== String(fid));
    if (fid != null && main && chosen[fid] != null) chosen[fid] = chosen[main.id];
    eachLayerBoth((L) => { if (chosen[L.id]) L.instrument = Object.assign({}, L.instrument, { kit: chosen[L.id] }); });
    warmPiece(cur);
    const name = (kitList().find((k) => k[0] === Object.values(chosen)[0]) || [, 'a new kit'])[1];
    return 'Drums → ' + name + ' — the beat itself kept';
  }
  function quickKey() {
    const k0 = keyOf(cur.cfg).kr, d = irand(1, 11), kr = (k0 + d) % 12;
    const f = formOf(), mv = (c) => Object.assign({}, c, { root: (c.root + d) % 12, intervals: c.intervals.slice() });
    Object.keys(f.secs).forEach((L) => { f.secs[L] = f.secs[L].map(mv); });
    cur.cfg.keyRoot = kr;
    if (playing) { try { E.getCfg().keyRoot = kr; } catch (e) {} }
    commitForm();
    cur.meta.key = NOTE[kr] + ' ' + cur.cfg.keyScale;
    return 'Key → ' + cur.meta.key + ' — the same progression, moved';
  }
  function quickTempo() {
    const now = +cur.meta.bpm || 120; let v = now;
    for (let t = 0; t < 6 && Math.abs(v - now) < 6; t++) v = planPiece(cur.meta.mode).bpm;
    applyTempo(v);
    return 'Tempo → ' + v + ' bpm';
  }
  function quickNotes() {
    const sd = irand(1, 2147483646);
    cur.cfg.seed = sd;
    // the bass's figure is a rule, not a draw — a new take gives it a new one too
    // (written on the piece; the restart below plays it)
    (cur.cfg.layers || []).forEach((L) => { if (roleName(L) === 'bass' && !isKit(L) && L.part && L.part.rhythm && L.part.rhythm.kind === 'euclid') writeBassFigure(L, cur.meta.mode, bassFigOf(L)); });
    keepSaved();
    if (playing) restartIfPlaying();
    return 'A new take — every layer re-rolls its notes, and the bass plays a new figure';
  }
  function quickStereo() {
    const placed = placeStereo(cur.cfg.layers || [], cur.meta.mode);
    placed.forEach(([L, m, v]) => { applyField(L, 'panMode', m); applyField(L, 'space', v); });
    return placed.length ? 'New stereo placement — ' + placed.filter((p) => p[1] === 'pan' && p[2]).map((p) => p[0].name + ' ' + posLabel(p[2])).join(', ') : null;
  }
  function quickSpace() {
    const rv = cur.cfg.reverb || {}, types = ['pro-hall', 'pro-chamber', 'pro-room', 'pro-plate'].filter((t) => t !== rv.type);
    const type = pick(types), size = type === 'pro-hall' ? irand(40, 64) : type === 'pro-room' ? irand(20, 36) : irand(28, 50);
    applySpace({ type, size });
    return 'Space → ' + (({ 'pro-hall': 'Hall', 'pro-chamber': 'Chamber', 'pro-room': 'Room', 'pro-plate': 'Plate' })[type]) + ' ' + size;
  }
  function onQuick(ev) {
    const b = ev.target.closest('button[data-q]'); if (!b || !cur || !cur.cfg || cur.comp) return;
    const q = b.dataset.q;
    if (q === 'drums' && !(cur.cfg.layers || []).some(isKit)) { $('ls-quick-hint').textContent = 'this piece has no drum layer'; return; }
    // Notes restarts on its own (smoothly); the rest land at the bottom of a dip
    const run = () => {
      let msg = null;
      try {
        msg = ({ master: quickMaster, stereo: quickStereo, inst: quickInstruments, drums: quickDrums, key: quickKey, tempo: quickTempo, notes: quickNotes, space: quickSpace,
          chords: () => (rerollChords() ? 'New chords: ' + cur.cfg.prog.name : null) })[q]();
      } catch (e) { console.warn('[lessen] quick edit', e); }
      if (!msg) { $('ls-quick-hint').textContent = 'nothing to change for that one'; return; }
      keepSaved();
      $('ls-quick-hint').textContent = msg;
      paint();
    };
    if (q === 'notes') run(); else smoothly(run);
  }
  // ↺ RESTORE — every setting back to `cur.orig` (the generated state)
  const restorable = () => !!(cur && cur.cfg && !cur.comp && cur.orig && cur.orig.cfg &&
    JSON.stringify(cur.cfg) !== JSON.stringify(cur.orig.cfg));
  function onRestore() {
    if (!restorable()) return;
    const go = () => {
      const wasPlaying = playing;
      if (playing) stop();
      cur.cfg = clone(cur.orig.cfg);
      cur.meta = clone(cur.orig.meta);
      ensureVibPatches(cur.cfg); warmPiece(cur);
      keepSaved();
      $('ls-quick-hint').textContent = 'Restored — every setting is back to how this piece was generated';
      if (wasPlaying) play({ fadeIn: true }); else paint();
    };
    smoothly(go);
  }
  // the edit tabs: Quick edit has nothing to shuffle on a composite (its tab is disabled
  // there, and a composite showing Quick edit shows nothing until the tab is changed)
  let editTab = '';
  function paintTabs() {
    const single = !!(cur && cur.cfg && !cur.comp);
    [['layers', 'ls-tab-layers', 'ls-layers-box'], ['var', 'ls-tab-var', 'ls-var-box'], ['quick', 'ls-tab-quick', 'ls-quick-box']].forEach(([k, tb, pn]) => {
      const sel = editTab === k;
      $(tb).classList.toggle('sel', sel);
      $(tb).setAttribute('aria-selected', String(sel));
      $(pn).hidden = !(sel && (k !== 'quick' || single));
    });
    $('ls-tab-quick').disabled = !single;
    $('ls-tab-var').classList.toggle('voff', !!(single && isVarOff(cur.meta)));
    $('ls-tab-quick').title = single ? 'Shuffle one thing, keep the rest' : (cur ? 'A composite has nothing to shuffle — edit its parts in Combine Pieces' : 'Generate or pick a Piece first');
  }
  function paintQuick() {
    const single = !!(cur && cur.cfg && !cur.comp);
    paintTabs();
    paintSteer();
    if (single) $('ls-quick').querySelector('[data-q="drums"]').disabled = !(cur.cfg.layers || []).some(isKit);
    $('ls-restore').disabled = !restorable();
  }

  // ── ADVANCED ▸ TEMPO — the current piece's bpm ───────────────────────────
  // Bloom reads the tempo every tick (`_ambBpm` ← #tempo-input), as Bloops'
  // own tempo field does, so a live change needs nothing more. Applied on
  // release, not per pixel of the drag. A Song's length follows the tempo.
  function paintTempo() {
    const row = $('ls-tempo-row'), single = !!(cur && cur.cfg && !cur.comp);
    row.hidden = !single;
    if (!single) return;
    const v = +cur.meta.bpm || 120;
    $('ls-tempo').value = v; $('ls-tempo-val').textContent = v + ' bpm';
  }
  function applyTempo(v) {
    if (!cur || !cur.cfg || cur.comp) return;
    v = Math.max(40, Math.min(200, v | 0));
    const old = +cur.meta.bpm || 120; if (v === old) return;
    let frac = 0;
    if (playing && cur.meta.durSec > 0) frac = Math.min(1, ((performance.now() - playStartMs) / 1000) / cur.meta.durSec);
    cur.cfg.bpm = v; cur.meta.bpm = v;
    if (cur.meta.bars) cur.meta.durSec = cur.meta.bars * (60 / v) * 4;
    if (playing) {
      setTempo(v);
      try { E.getCfg().bpm = v; } catch (e) {}
      if (cur.meta.length === 'song') {   // keep the place, re-time the rest
        playStartMs = performance.now() - frac * cur.meta.durSec * 1000;
        scheduleEnd(frac * cur.meta.durSec);
      }
    }
    keepSaved();
    paint();
  }

  // ── ADVANCED ▸ CHORDS — the Piece's progression, and how it cadences ─────
  // `cfg.prog.chords` ({root pc, intervals}) at `cfg.barsPerChord` bars each —
  // the same store Bloom's progression editor writes. An edit lands on the piece
  // and, while playing, on the sounding copy (the chord clock reads it live).
  // When the cycle's length changes, layers sized to the old cycle are refitted,
  // Following / Drifting drones re-count their strikes, and a Song's length is
  // re-rounded to whole cycles.
  const QUAL = { '0,4,7': '', '0,3,7': 'm', '0,3,6': '°', '0,4,8': '+', '0,4,7,11': 'maj7', '0,4,7,10': '7', '0,3,7,10': 'm7',
    '0,3,6,10': 'ø7', '0,3,6,9': '°7', '0,3,7,11': 'm(maj7)', '0,4,8,11': '+maj7', '0,2,7': 'sus2', '0,5,7': 'sus4' };
  const chordName = (c) => NOTE[c.root] + (QUAL[(c.intervals || []).slice().sort((a, b) => a - b).join(',')] ?? '');
  const sameChord = (a, b) => a && b && a.root === b.root && (a.intervals || []).join(',') === (b.intervals || []).join(',');
  function keyOf(cfg) {
    let kr = 0; try { kr = _ambKeyRootPc(cfg); } catch (e) { kr = cfg.keyRoot | 0; }
    const ks = chordScaleOf(cfg.keyScale);
    let iv = (typeof SCALES !== 'undefined') ? SCALES[ks] : null;
    if (!Array.isArray(iv) || iv.length !== 7) iv = [0, 2, 4, 5, 7, 9, 11];
    return { kr, ks, iv, minor: iv[2] === 3 };
  }
  const romanOne = (c, k) => { try { return _ambPeRoman(c, k.kr, k.ks) || ''; } catch (e) { return ''; } };
  function chordAtDeg(k, d, seventh) {
    const at = (j) => k.iv[(d + j) % 7] + (d + j >= 7 ? 12 : 0);
    const ints = [0, at(2) - k.iv[d], at(4) - k.iv[d]];
    if (seventh) ints.push(at(6) - k.iv[d]);
    return { root: (k.kr + k.iv[d]) % 12, intervals: ints.map((x) => ((x % 12) + 12) % 12) };
  }
  // every chord the key builds (triads, then 7ths), then the parallel key's borrowed triads
  function chordChoices(cfg) {
    const k = keyOf(cfg), out = [];
    const add = (c, tag) => { if (!out.some((x) => sameChord(x, c))) out.push(Object.assign(c, { tag })); };
    for (let d = 0; d < 7; d++) add(chordAtDeg(k, d, false), 'In key');
    for (let d = 0; d < 7; d++) add(chordAtDeg(k, d, true), 'In key — 7ths');
    const par = { kr: k.kr, ks: k.minor ? 'major' : 'minor', iv: k.minor ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10] };
    for (let d = 0; d < 7; d++) add(chordAtDeg(par, d, false), 'Borrowed from ' + (k.minor ? 'major' : 'minor'));
    add({ root: (k.kr + 7) % 12, intervals: [0, 4, 7] }, 'Borrowed from ' + (k.minor ? 'major' : 'minor'));   // a major V, always
    return out;
  }
  // CADENCE — the move from the progression's LAST chords back into its first
  // (a Piece loops, so "home" is where it starts). Each choice is a written-out
  // tail in this key; the options name the motion in roman numerals and the hint
  // spells the actual chords and the feel. Applying one rewrites the tail.
  const relOf = (c, k) => ((c.root - k.kr) % 12 + 12) % 12;
  const triadAt = (k, semis, ints) => ({ root: (k.kr + semis) % 12, intervals: ints });
  function cadences(k) {
    const V = triadAt(k, 7, [0, 4, 7]), V7 = triadAt(k, 7, [0, 4, 7, 10]);
    const IV = chordAtDeg(k, 3, false);
    const ii = chordAtDeg(k, 1, false), pre = ii.intervals.includes(6) ? IV : ii;   // ii, or IV/iv when ii is diminished
    const sub = k.minor ? triadAt(k, 8, [0, 4, 7]) : chordAtDeg(k, 5, false);      // vi, or ♭VI in minor (a stable landing)
    const list = [
      { id: 'auth-ii', grp: 'Strong return home', tail: [pre, V7], feel: 'the classic pull home — predominant, dominant 7th, then home' },
      { id: 'auth-iv', grp: 'Strong return home', tail: [IV, V], feel: 'firm and plain — the hymn and rock ending' },
      { id: 'auth-v', grp: 'Strong return home', tail: [V7], feel: 'one dominant 7th straight home — short and direct' },
      { id: 'plagal', grp: 'Soft return', tail: [IV], feel: 'the gentle “amen” ending' },
      { id: 'plagal-minor', grp: 'Soft return', tail: [triadAt(k, 5, [0, 3, 7])], feel: 'a minor iv borrowed into a major key — bittersweet', majorOnly: true },
      { id: 'backdoor', grp: 'Soft return', tail: [triadAt(k, 10, [0, 4, 7, 10])], feel: 'the “backdoor” — ♭VII7 slides home, warm and soulful' },
      { id: 'deceptive', grp: 'Surprise', tail: [V, sub], feel: 'sets up home, then sidesteps to ' + (k.minor ? '♭VI' : 'vi') + ' before starting over' },
      { id: 'phrygian', grp: 'Dark fall', tail: [triadAt(k, 1, [0, 4, 7])], feel: 'a half-step fall home — Spanish, dark', minorOnly: true },
    ];
    return list.filter((c) => !(c.majorOnly && k.minor) && !(c.minorOnly && !k.minor));
  }
  // which cadence a progression ends with: an exact written tail first (longest
  // first), then by the last ROOTS, so a generated V or V7 ending still reads right
  function cadenceOf(chords, cfg) {
    const k = keyOf(cfg), n = chords.length;
    if (n < 2) return 'open';
    const exact = cadences(k).slice().sort((a, b) => b.tail.length - a.tail.length)
      .find((c) => c.tail.length < n && c.tail.every((t, i) => sameChord(t, chords[n - c.tail.length + i])));
    if (exact) return exact.id;
    const rels = chords.map((c) => relOf(c, k)), last = rels[n - 1], prev = rels[n - 2];
    const sub = k.minor ? 8 : k.iv[5];
    if (prev === 7 && last === sub) return 'deceptive';
    if (last === 7) return (prev === k.iv[1] && !chordAtDeg(k, 1, false).intervals.includes(6)) ? 'auth-ii' : (prev === 5 ? 'auth-iv' : 'auth-v');
    if (last === 5) return (!k.minor && (chords[n - 1].intervals || []).includes(3)) ? 'plagal-minor' : 'plagal';
    if (last === 10) return 'backdoor';
    if (last === 1 && k.minor) return 'phrygian';
    return 'open';
  }
  function withCadence(chords, id, cfg) {
    const k = keyOf(cfg), out = chords.map((c) => Object.assign({ root: c.root, intervals: c.intervals.slice() }, c.bars > 0 ? { bars: c.bars } : {}));
    const cad = cadences(k).find((c) => c.id === id);
    if (!cad) return out;
    while (out.length < cad.tail.length + 1) out.push(chordAtDeg(k, 0, false));   // keep a start to come home to
    cad.tail.forEach((c, i) => { const at = out.length - cad.tail.length + i; out[at] = Object.assign({ root: c.root, intervals: c.intervals.slice() }, out[at].bars > 0 ? { bars: out[at].bars } : {}); });
    return out;
  }
  function cycleOf(cfg) { const bpc = Math.max(1, cfg.barsPerChord | 0 || 1); return ((cfg.prog && cfg.prog.chords) || []).reduce((t, c) => t + (c.bars > 0 ? c.bars : bpc), 0); }
  function refit(cfg, oldCycle) {
    const nc = cycleOf(cfg);
    if (nc === oldCycle) return;
    (cfg.layers || []).forEach((L) => {
      if (L.part && L.part.bars === oldCycle) L.part.bars = nc;
      if (isDrone(L) && motionOf(L) !== 'hold') writeMotion(L, motionOf(L), cfg);
    });
  }
  let selChord = 0;
  let selSec = 'A';   // the Changes section the Chords editor is on (see CHORDS ▸ CHANGES)
  function applyProg(chords, bpc) {
    if (!cur || !cur.cfg) return;
    const apply = (cfg) => {
      const old = cycleOf(cfg);
      cfg.prog = Object.assign({}, cfg.prog, { on: true, chords: chords.map((c) => Object.assign({ root: c.root, intervals: c.intervals.slice() }, c.bars > 0 ? { bars: c.bars } : {})) });
      delete cfg.prog.parts;
      if (bpc) cfg.barsPerChord = bpc;
      cfg.prog.name = chords.map((c) => romanOne(c, keyOf(cfg))).filter(Boolean).join('–') || 'Lessen';
      refit(cfg, old);
    };
    apply(cur.cfg);
    if (playing) { try { const lc = E.getCfg(); apply(lc); _ambAutoSyncFreeForProg(E, lc); } catch (e) {} }
    improv.slot = -1; improv.plan = null; improv.now = null; improv.back = 0;   // an edit is the new starting point
    const m = cur.meta, cyc = cycleOf(cur.cfg), barSec = (60 / (+m.bpm || 120)) * 4;
    m.prog = cur.cfg.prog.name;
    if (m.length === 'song') { m.bars = Math.max(cyc, Math.round((m.durSec || cyc * barSec) / barSec / cyc) * cyc); m.durSec = m.bars * barSec; if (playing) scheduleEnd(passSec()); }
    else { m.bars = cyc; m.durSec = m.length === 'loop' ? cyc * barSec : 0; }
    keepSaved();
    paint();
  }
  // ── CHORDS ▸ IMPROVISE — the progression never comes round the same ──────
  // `meta.improv` {on, vary}. While playing, the SOUNDING copy's chords are
  // rewritten one cycle ahead, never the piece's: Bloom's chord clock is a pure
  // function of time over the chord lengths (`_ambProgStepAt`), and every onset
  // reads its chord at that moment, so a slot written after it has played is
  // heard the next time round — seamlessly, with nothing restarted.
  //   • entering slot 1 → plan the NEXT cycle (new changes, a new ending; now
  //     and then the same changes ending another way), write slot 0;
  //   • entering slot i → write slot i−1; entering slot 0 → write the last.
  //   • Varied lengths: entering the LAST slot, the chords before it trade
  //     lengths with the same total, so the cycle — and every layer sized to
  //     it — keeps its length, and the clock does not jump. The last chord's
  //     length never changes (it is sounding when the others are rewritten).
  const improvCfg = () => (cur && cur.meta && cur.meta.improv) || {};
  function harmonyOf(m) { return m.mode === 'ambient' ? AMBIENT_HARMONY : (MOOD_HARMONY[m.mood] || { cadence: 'authentic', sevenths: 0.2 }); }
  function fitCount(chords, n) {
    if (!chords || !chords.length) return null;
    const out = chords.slice(0, n);
    while (out.length < n) out.splice(out.length - 1, 0, out[Math.max(0, out.length - 2)]);   // pad before the ending
    return out.map((c) => ({ root: c.root, intervals: c.intervals.slice() }));
  }
  function varyLengths(sum, n) {
    // the cycle's chords-before-the-last, re-cut: whole bars (half bars when that is all there is room for)
    const u = sum >= 2 * n ? 1 : 0.5, units = Math.round(sum / u);
    if (n < 2 || units < n || Math.random() < 0.35) return null;   // a third of the time it plays even
    const out = new Array(n).fill(1);
    for (let left = units - n; left > 0; left--) out[irand(0, n - 1)]++;
    return out.map((x) => x * u);
  }
  function improvPlan(lc) {
    const m = cur.meta, n = lc.prog.chords.length, k = keyOf(lc);
    let chords = null;
    if (improv.now && Math.random() < 0.3) chords = fitCount(improv.now, n);   // the same changes again…
    else {
      try {
        if (bandMode(m.mode)) chords = fitCount(catalogProg(m.length, n) || catalogProg(m.length, 0), n);
        if (!chords) { const h = harmonyOf(m); chords = fitCount(functionalProg(n, h.cadence, h.sevenths), n); }
      } catch (e) { console.warn('[lessen] improvise', e); }
    }
    if (!chords) return null;
    const cads = cadences(k);   // …ending a new way, most of the time
    if (n >= 3 && cads.length && Math.random() < 0.7) chords = withCadence(chords, pick(cads).id, lc);
    // lengths: a fresh cut when Varied, else the piece's own (undoing an earlier cut)
    const cut = improvCfg().vary ? varyLengths(headBars(lc), n - 1) : null;
    return withLengths(chords, cut);
  }
  const lenOf = (cfg, c) => (c.bars > 0 ? c.bars : Math.max(0.01, cfg.barsPerChord || 1));
  function headBars(cfg) { const ch = cfg.prog.chords; return ch.slice(0, ch.length - 1).reduce((t, c) => t + lenOf(cfg, c), 0); }
  // the chords before the last get explicit lengths: `cut`, or the written piece's
  function withLengths(chords, cut) {
    const w = cur.cfg.prog.chords, n = chords.length;
    return chords.map((c, i) => (i < n - 1 ? Object.assign({}, c, { bars: cut ? cut[i] : lenOf(cur.cfg, w[i] || c) }) : c));
  }
  function improvTick() {
    // after Improvise is turned off it runs one more cycle, writing the piece's own chords back (`back`)
    if (!playing || !cur || cur.comp || varOff() || !(improvCfg().on || improv.back) || typeof _ambProgStepAt !== 'function') return;
    let lc = null, step = 0;
    try { lc = E.getCfg(); step = _ambProgStepAt(E, Tone.now()); } catch (e) { return; }
    const chs = lc && lc.prog && lc.prog.chords, n = chs ? chs.length : 0;
    if (n < 2 || !Number.isFinite(step)) return;
    const slot = ((step % n) + n) % n;
    if (slot === improv.slot) return;
    const first = improv.slot < 0;
    improv.slot = slot;
    if (first) return;   // start counting at the first change
    const put = (i, c) => { const was = chs[i]; chs[i] = Object.assign({ root: c.root, intervals: c.intervals.slice() }, was && was.bars > 0 ? { bars: was.bars } : {}); };
    if (slot === 1) {
      if (improvCfg().on) {
        const plan = improvPlan(lc);
        if (plan) { improv.plan = plan; improv.now = plan; paintImprov(); }
      } else if (--improv.back <= 0) { improv.back = 0; improv.plan = null; return; }   // the piece's chords are all back
    }
    const P = improv.plan; if (!P || P.length !== n) return;
    const done = (slot - 1 + n) % n;
    if (P[done]) put(done, P[done]);
    if (slot === n - 1) P.forEach((c, i) => { if (i < n - 1 && c.bars > 0 && chs[i].bars !== c.bars) chs[i].bars = c.bars; });
  }
  function onImprov(patch) {
    if (!cur || !cur.cfg || cur.comp) return;
    cur.meta.improv = Object.assign({ on: false, vary: false }, cur.meta.improv, patch);
    if (!cur.meta.improv.on && playing && improv.plan) {
      // back to the written chords the same way they were left: rolled in a slot at a
      // time over one more cycle (swapping the array whole would jump the chord clock)
      improv.plan = withLengths(cur.cfg.prog.chords.map((c) => ({ root: c.root, intervals: c.intervals.slice() })), null);
      improv.now = null; improv.back = 2;
    } else if (cur.meta.improv.on && playing && improv.back) {
      improv.back = 0;   // turned straight back on: carry on improvising from the next plan
    }
    // Varied lengths: a following drone strikes every bar, so it still lands on each change
    const unit = cur.meta.improv.on && cur.meta.improv.vary ? 1 : 0;
    eachLayerBoth((L) => { if (isDrone(L) && motionOf(L) === 'follow') writeMotion(L, 'follow', cur.cfg, unit); });
    keepSaved(); paintProg();
  }
  // ── SOUND ▸ OCTAVE — this layer up or down an octave ─────────────────────
  // `instrument.register` (1–8, read per note — the next note is heard there).
  // A drum kit has no register.
  const regOf = (L) => ((L.instrument && L.instrument.register) | 0) || 4;
  function shiftOctave(d, L) {
    if (!L || isKit(L)) return;
    if (regOf(L) + d < 1 || regOf(L) + d > 8) return;
    fluxEdit((x) => { x.instrument = Object.assign({}, x.instrument, { register: regOf(x) + d }); });
  }
  function paintOctave(L) {
    const ok = !!L && !isKit(L);
    $('ls-oct-row').hidden = !ok; if (!ok) return;
    const r = regOf(L), bs = $('ls-oct').querySelectorAll('button');
    bs[0].disabled = r <= 1; bs[1].disabled = r >= 8;
    $('ls-oct-hint').textContent = 'octave ' + r + ' of 8' + (r <= 1 ? ' — the lowest' : r >= 8 ? ' — the highest' : '');
  }
  function paintImprov() {
    const iv = improvCfg(), on = !!iv.on;
    $('ls-prog-mode').innerHTML = [['repeat', 'Repeat'], ['improv', 'Improvise']].map(([id, lab]) => {
      const sel = (id === 'improv') === on;
      return '<button type="button" class="' + (sel ? 'sel' : '') + '" data-impv="' + id + '" role="radio" aria-checked="' + sel + '">' + lab + '</button>';
    }).join('');
    $('ls-prog-vary').innerHTML = [['steady', 'Steady'], ['vary', 'Varied']].map(([id, lab]) => {
      const sel = (id === 'vary') === !!iv.vary;
      return '<button type="button" class="' + (sel ? 'sel' : '') + '" data-impv="' + id + '" role="radio" aria-checked="' + sel + '"' + (on ? '' : ' disabled') + '>' + lab + '</button>';
    }).join('');
    $('ls-prog-vary-row').classList.toggle('off', !on);
    const live = on && playing && improv.now ? ' Coming up: ' + improv.now.map((c) => chordName(c) + (c.bars > 0 && iv.vary ? ' (' + c.bars + ')' : '')).join(' → ') + '.' : '';
    $('ls-prog-mode-hint').textContent = on
      ? 'keeps inventing new changes and endings in this key, a cycle at a time — the chords above are where it starts.' + live
      : 'plays the chords above round and round';
    $('ls-prog-vary-hint').textContent = !on ? 'with Improvise: how long each chord plays changes as it goes'
      : iv.vary ? 'the chords before the last trade lengths each time round — the cycle stays ' + cycleOf(cur.cfg) + ' bars'
      : 'each chord keeps its length';
  }

  // ── VARIATION ▸ BREAKS — layers drop out for a phrase and come back ──────
  // `meta.breaks` {layer id: 'some' | 'often'}. Decided on 4-bar phrase lines,
  // just before each one; a resting layer's gate closes over 0.3 s INTO the
  // line and opens on it (the mute gates — the notes go on underneath, so it
  // comes back mid-figure, as a player re-entering would). Never more than half
  // the sounding layers rest at once, so the music thins but never stops.
  // the chance (0–60 %) the layer sits out the next phrase; Pieces saved with
  // the old three-way choice read 'some' as 18 and 'often' as 35
  const BREAK_OLD = { some: 18, often: 35 };
  function breakPct(v) { return typeof v === 'number' ? Math.max(0, Math.min(60, v)) : (BREAK_OLD[v] || 0); }
  const breakOf = (L) => breakPct(cur && cur.meta && cur.meta.breaks && cur.meta.breaks[L.id]);
  function breaksTick() {
    if (!playing || !cur || cur.comp || !cur.cfg || varOff()) return;
    const bks = cur.meta.breaks || {};
    const anyRest = Object.keys(brk.resting).length;
    if (!anyRest && !Object.keys(bks).some((id) => breakPct(bks[id]) > 0)) return;
    const anchor = E._barGridAnchor; if (!Number.isFinite(anchor)) return;
    let bq = 4; try { bq = _ambBarQ() || 4; } catch (e) {}
    const phSec = 4 * bq * 60 / Math.max(20, +cur.meta.bpm || 120), now = Tone.now();
    const next = Math.floor((now - anchor) / phSec) + 1, at = anchor + next * phSec;
    if (at - now > 0.9 || next <= brk.decided) return;
    brk.decided = next;
    if (next < 2) return;   // let the piece say itself first
    const ls = cur.cfg.layers || [];
    const base = ls.filter((L) => L.on !== false && (!anySolo() || !!L.solo));   // what would sound with no breaks
    const was = Object.assign({}, brk.resting);
    Object.keys(brk.resting).forEach((id) => { if (brk.resting[id] <= next) delete brk.resting[id]; });
    const minPlaying = Math.max(1, Math.ceil(base.length / 2));
    shuffle(base).forEach((L) => {
      const p = breakPct(bks[L.id]) / 100; if (!p || brk.resting[L.id] || was[L.id]) return;   // never straight back out
      const playingNow = base.filter((x) => !brk.resting[x.id]).length;
      if (playingNow - 1 < minPlaying || Math.random() >= p) return;
      brk.resting[L.id] = next + (Math.random() < 0.3 ? 2 : 1);
    });
    ls.forEach((L) => {
      const r0 = !!was[L.id], r1 = !!brk.resting[L.id];
      if (r0 === r1 || L.on === false || (anySolo() && !L.solo)) return;
      if (r1) { setGate(L, false, 0.3, at - 0.3); brk.closeAt[L.id] = at; } else setGate(L, true, 0.02, at - 0.01);
    });
    setTimeout(paintRests, Math.max(0, (at - now) * 1000));
  }
  // the chips show who is resting, without rebuilding the editor under a drag
  // the chips' state RIGHT NOW: playing (lit), sitting out (dim), on a break (dashed).
  // Repainted at every change of who plays — play / stop, mute, solo, and each bar
  // line a break, a section or a fill switches on.
  function paintRests() {
    const ls = (cur && cur.cfg && cur.cfg.layers) || [], by = (id) => ls.find((x) => String(x.id) === String(id));
    const live = (L) => playing && L.on !== false && audible(L);
    document.querySelectorAll('#ls-layers .lyr[data-lid], #ls-layers .lyr-part[data-lid]').forEach((b) => {
      const L = by(b.dataset.lid); if (!L) return;
      const r = !!brk.resting[L.id];
      b.classList.toggle('resting', r && b.classList.contains('lyr'));
      b.classList.toggle('quiet', L.on !== false && !audible(L));
      b.classList.toggle('live', live(L));
      if (b.classList.contains('lyr')) b.title = r ? 'Taking a break — back at the next phrase' : '';
    });
    document.querySelectorAll('#ls-layers .lyr-grp[data-ids]').forEach((g) => {
      const ms = g.dataset.ids.split(',').map(by).filter(Boolean);
      g.classList.toggle('live', ms.some(live));
      g.classList.toggle('quiet', ms.every((L) => L.on !== false && !audible(L)));
    });
  }
  function writeBreak(pct, L) {
    if (!L || !cur) return;
    cur.meta.breaks = Object.assign({}, cur.meta.breaks);
    if (pct > 0) cur.meta.breaks[L.id] = pct; else delete cur.meta.breaks[L.id];
    if (!(pct > 0) && brk.resting[L.id]) { delete brk.resting[L.id]; syncGates(0.05); paintRests(); }   // back now
    keepSaved(); paintEditor();
  }
  function paintProg() {
    const box = $('ls-prog-box'), single = !!(cur && cur.cfg && !cur.comp && cur.cfg.prog && (cur.cfg.prog.chords || []).length);
    box.hidden = !single;
    if (!single) return;
    paintSecs();
    paintCad();
    paintSalt();
    const cfg = cur.cfg, k = keyOf(cfg), chords = secChords(), cad = cadenceOf(chords, cfg);
    selChord = Math.max(0, Math.min(chords.length - 1, selChord));
    $('ls-prog-sum').textContent = chords.length + ' chords · ' + cycleOf(cfg) + ' bars · ' + NOTE[k.kr] + ' ' + cfg.keyScale;
    const cads = cadences(k), cadObj = cads.find((c) => c.id === cad), tailN = cadObj ? cadObj.tail.length : 0;
    const fmtBars = (b) => (b === 0.5 ? '½' : String(b));
    $('ls-prog-chips').innerHTML = chords.map((c, i) => '<button type="button" class="chd' + (i === selChord ? ' sel' : '') +
      (i >= chords.length - tailN ? ' cad' : '') +
      '" data-ci="' + i + '" role="option" aria-selected="' + (i === selChord) + '"><b>' + esc(romanOne(c, k) || '?') + '</b><small>' + esc(chordName(c)) + '</small>' +
      (c.bars > 0 ? '<em>' + fmtBars(c.bars) + (c.bars === 1 || c.bars === 0.5 ? ' bar' : ' bars') + '</em>' : '') + '</button>').join('');
    const dflt = cfg.barsPerChord || 2;
    $('ls-prog-len').innerHTML = '<option value="0">Default (' + dflt + (dflt === 1 ? ' bar' : ' bars') + ')</option>' +
      [0.5, 1, 2, 3, 4, 6, 8].map((b) => '<option value="' + b + '"' + (chords[selChord].bars === b ? ' selected' : '') + '>' + fmtBars(b) + (b <= 1 ? ' bar' : ' bars') + '</option>').join('');
    const choices = chordChoices(cfg), curC = chords[selChord];
    let html = '', tag = null;
    if (!choices.some((c) => sameChord(c, curC))) html += '<option value="cur" selected>' + esc((romanOne(curC, k) || '') + ' — ' + chordName(curC)) + '</option>';
    choices.forEach((c, i) => {
      if (c.tag !== tag) { if (tag !== null) html += '</optgroup>'; html += '<optgroup label="' + esc(c.tag) + '">'; tag = c.tag; }
      html += '<option value="' + i + '"' + (sameChord(c, curC) ? ' selected' : '') + '>' + esc((romanOne(c, k) || '?') + ' — ' + chordName(c)) + '</option>';
    });
    $('ls-prog-chord').innerHTML = html + '</optgroup>';
    // options: the motion in roman numerals, grouped by feel; the hint spells the chords
    const home = chords[0], homeR = romanOne(home, k) || 'home';
    const motion = (c) => c.tail.map((t) => romanOne(t, k) || '?').join(' → ') + ' → ' + homeR;
    let ch = '<option value="open"' + (cad === 'open' ? ' selected' : '') + '>Keep my ending</option>', grp = null;
    cads.forEach((c) => {
      if (c.grp !== grp) { if (grp) ch += '</optgroup>'; ch += '<optgroup label="' + esc(c.grp) + '">'; grp = c.grp; }
      ch += '<option value="' + c.id + '"' + (c.id === cad ? ' selected' : '') + '>' + esc(motion(c)) + '</option>';
    });
    $('ls-prog-cad').innerHTML = ch + '</optgroup>';
    $('ls-prog-cad-hint').textContent = cadObj
      ? cadObj.tail.map(chordName).join(' → ') + ' → ' + chordName(home) + ' — ' + cadObj.feel + (relOf(home, k) !== 0 ? ' (lands on your first chord, ' + chordName(home) + ', not ' + NOTE[k.kr] + ')' : '')
      : 'the ending is yours — pick one above to rewrite the last chords';
    $('ls-prog-bpc').value = String(cfg.barsPerChord || 2);
    paintImprov();
    const btn = (a) => $('ls-prog-box').querySelector('[data-p="' + a + '"]');
    btn('left').disabled = selChord === 0; btn('right').disabled = selChord === chords.length - 1;
    btn('del').disabled = chords.length <= 1; btn('dup').disabled = chords.length >= 16;
  }
  // 🎲 a new progression in the Piece's own style (catalog for the band styles,
  // composed for the rest), honouring the chord-count choice. Returns success.
  function rerollChords(oneSection) {
    if (!cur || !cur.cfg) return false;
    if (!playing) setEngineCfg(clone(cur.cfg));   // the generators read the key from the engine's config
    const f = formOf();
    if (f && Object.keys(f.secs).length > 1) {   // several changes: one section from the editor, all of them from Quick edit
      const m = cur.meta, ids = oneSection ? [selSec] : Object.keys(f.secs);
      ids.forEach((L) => { const others = Object.keys(f.secs).filter((x) => x !== L).map((x) => f.secs[x]); f.secs[L] = sectionProg(m.mode, m.length, { mood: m.mood }, true, others); });
      selChord = 0; commitForm(); return true;
    }
    const m = cur.meta, want = +$('ls-prog-n').value || 0; let nc = null;
    try {
      if (bandMode(m.mode)) nc = catalogProg(m.length, want);
      if (!nc) {
        const h = m.mode === 'ambient' ? AMBIENT_HARMONY : (MOOD_HARMONY[m.mood] || { cadence: 'authentic', sevenths: 0.2 });
        nc = functionalProg(want || (m.length === 'loop' ? 4 : pick([4, 6, 8])), h.cadence, h.sevenths);
      }
    } catch (e) { console.warn('[lessen] new chords', e); }
    if (!nc || !nc.length) return false;
    selChord = 0; commitSec(nc); return true;
  }
  // ── VARIATION ▸ AUTOMATION — the app moves parameters on its own ───────────────────
  // (user, 2026-12-27: "macro automation … like Bloom ramp"). These ARE Bloom's ramps
  // (`cfg.ramps`, run by the engine's own ramp clock from play start, 25 ms): one row =
  // one ramp on ONE layer parameter — Shape (sine Swell / triangle Rise & fall / saw
  // Build / random Drift), Over N bars (`syncBars` + `periodBars`), From → To (`a`/`b`,
  // PERCENT of the parameter's range, which is how Bloom stores them; shown in the
  // parameter's own units). Ramps write the ENGINE's copy only — the piece keeps its
  // base values — so switching a row off or removing it puts the base value back.
  // Generate adds a few (`lessen.autoGen`: Off / Gentle / Lively), by role.
  // [key, label, min, max, default when absent, group, who] — min/max are the ENGINE's
  // own ranges (`_AMB_RAMP_PARAMS.v2` / `_AMB_FX_RAMP`), since a/b are % of them.
  // who: '' any layer · 'tone' not drums · 'chord' plays chords · 'mixed' chords + a line · 'echo' has an echo
  const AUTO_PARAMS = [
    ['level', 'Level', 0, 100, 70, 'Sound', ''], ['revSend', 'Reverb', 0, 100, 20, 'Sound', ''],
    ['cutoff', 'Brightness', 0, 100, 100, 'Sound', ''], ['reso', 'Resonance', 0, 100, 0, 'Sound', ''],
    ['delay.mix', 'Echo', 0, 100, 0, 'Sound', 'echo'], ['delay.feedback', 'Echo repeats', 0, 95, 30, 'Sound', 'echo'],
    ['instrument.attack', 'Attack (ms)', 0, 8000, 10, 'Sound', 'tone'], ['instrument.release', 'Release (ms)', 0, 12000, 400, 'Sound', 'tone'],
    ['mod.vca.depth', 'Tremolo', 0, 100, 0, 'Sound', ''], ['mod.vco.depth', 'Vibrato', 0, 100, 0, 'Sound', 'tone'],
    ['mod.vcf.depth', 'Filter wobble', 0, 100, 0, 'Sound', ''],
    ['part.shape.lenRatio', 'Note length', 5, 100, 80, 'Notes', 'tone'], ['part.pitch.voices', 'Voicings (notes)', 1, 9, 3, 'Notes', 'chord'],
    ['part.pitch.variety', 'Voicing variety', 0, 100, 0, 'Notes', 'chord'], ['part.pitch.mix', 'Chords vs line', 0, 100, 50, 'Notes', 'mixed'],
    ['part.pitch.roam', 'Roam', 0, 100, 0, 'Notes', 'tone'], ['part.pitch.span', 'Range', 1, 12, 5, 'Notes', 'tone'],
    ['ornament', 'Ornaments', 0, 100, 0, 'Notes', 'tone'], ['slide', 'Slide', 0, 100, 0, 'Notes', 'tone'], ['motion', 'Wobble', 0, 100, 0, 'Notes', 'tone'],
    ['breath.amount', 'Space', 0, 100, 0, 'Rhythm', 'tone'], ['flourish.amount', 'Bursts', 0, 100, 0, 'Rhythm', 'tone'],
    ['flourish.wild', 'Burst size', 0, 100, 50, 'Rhythm', 'tone'], ['phrasing', 'Gestures', 0, 100, 0, 'Rhythm', 'tone'],
    ['strum', 'Strum', 0, 100, 0, 'Rhythm', 'chord'], ['strumLoose', 'Strum looseness', 0, 100, 0, 'Rhythm', 'chord'],
    ['strumFidelity', 'Strum order wander', 0, 100, 0, 'Rhythm', 'chord'],
    ['restProb', 'Rests', 0, 100, 0, 'Rhythm', ''], ['swing', 'Swing', 0, 100, 50, 'Rhythm', ''], ['accent', 'Accent', 0, 100, 0, 'Rhythm', ''],
    ['ghosts', 'Ghost notes', 0, 100, 0, 'Rhythm', ''], ['humanize', 'Humanize', 0, 100, 0, 'Rhythm', ''],
    ['part.rhythm.chance', 'Chance', 0, 100, 100, 'Rhythm', ''], ['part.timing.ratchet.chance', 'Ratchets', 0, 100, 0, 'Rhythm', '']];
  const AUTO_NOW = /^(level|revSend|cutoff|reso|delay\.|instrument\.|mod\.)/;   // heard at once; the rest from the scheduled frontier
  const AUTO_WAVES = [['sine', 'Swell'], ['triangle', 'Rise & fall'], ['saw', 'Build'], ['random', 'Drift']];
  const AUTO_BARS = [2, 4, 8, 16, 32];
  function autoGenPref() { try { return localStorage.getItem('lessen.autoGen') || 'gentle'; } catch (e) { return 'gentle'; } }
  const AUTO_GEN_HINT = { off: 'Generate adds no automation — add your own below', gentle: 'Generate adds one or two slow, narrow moves',
    lively: 'Generate adds two to four quicker, wider moves' };
  const autoSpec = (key) => AUTO_PARAMS.find((p) => p[0] === key);
  const autoKey = (r) => { const t = (r.targets || [])[0] || '', i = t.indexOf('.'); return { lid: +t.slice(3, i), key: t.slice(i + 1) }; };
  const autoPct = (sp, v) => Math.round((Math.max(sp[2], Math.min(sp[3], v)) - sp[2]) / (sp[3] - sp[2]) * 100);
  const autoReal = (sp, pct) => Math.round(sp[2] + pct / 100 * (sp[3] - sp[2]));
  function autoBase(L, sp) { const v = getPath(L, sp[0]); return Number.isFinite(+v) && v !== '' && v != null ? +v : sp[4]; }
  function autoParamsFor(L) {
    const kit = isKit(L), t = L.part && L.part.pitch;
    return AUTO_PARAMS.filter((p) => {
      const w = p[6];
      if (w === 'tone' || w === 'chord' || w === 'mixed') { if (kit) return false; }
      if (w === 'chord') return voiceOk(L);
      if (w === 'mixed') return !!(t && t.kind === 'mixed');
      if (w === 'echo') return !!(L.delay && (L.delay.on || +L.delay.mix > 0));
      return true;
    });
  }
  function rampsOf() { return (cur && cur.cfg && Array.isArray(cur.cfg.ramps)) ? cur.cfg.ramps : []; }
  function newRamp(L, key, a, b, bars, wave) {
    const id = rampsOf().reduce((m, r) => Math.max(m, r.id | 0), 0) + 1;
    return { id, on: true, targets: ['v2:' + (L.id | 0) + '.' + key], layerKey: 'v2:' + (L.id | 0), a, b, syncBars: true, periodBars: bars, wave, holdBars: 0, holdMs: 0 };
  }
  // put a parameter back to the piece's own value on the playing engine (a ramp left it wherever it was)
  function autoRestore(lid, key) {
    if (!playing) return;
    const L = (cur.cfg.layers || []).find((x) => (x.id | 0) === (lid | 0)); if (!L) return;
    const sp = autoSpec(key), v = getPath(L, key);
    eachLiveLayer(L.id, (x) => {
      if (v === undefined) { const ks = key.split('.'), last = ks.pop(), o = getPath(x, ks.join('.')) || (ks.length ? null : x); if (o) delete o[last]; }
      else setPath(x, key, v);
      _E = E;
      try {
        const k = 'v2:' + x.id;
        if (key === 'level') { const e = E.mod && E.mod[k]; if (e && e.levelGain) e.levelGain.gain.value = _ambLevelGain(v == null ? sp[4] : v); }
        else if (key === 'cutoff') _ambApplyLayerFilter(k, x);
        else if (key === 'revSend') _ambApplyLayerFx(k, x);
        else if (key.indexOf('mod.') === 0) _ambSyncModsSoon(E);
      } catch (e) {}
    });
  }
  // the ONE writer: the piece's list, and the playing engine's
  function writeRamps(list, opts) {
    if (!cur || !cur.cfg) return;
    cur.cfg.ramps = clone(list);
    if (playing) {
      try {
        const lc = E.getCfg(); lc.ramps = clone(list);
        E._cfg = E.getCfg();
        if (list.some((r) => r.on)) _ambStartRampClock(E);
      } catch (e) { console.warn('[lessen] ramps', e); }
    }
    if (opts && opts.restore) autoRestore(opts.restore.lid, opts.restore.key);
    if (opts && opts.key) hearSoon(AUTO_NOW.test(opts.key) ? 'now' : 'notes');
    keepSaved();
    paintAuto();
  }
  function editRamp(id, fn) {
    const list = clone(rampsOf()), r = list.find((x) => x.id === id); if (!r) return;
    const before = autoKey(r), wasOn = r.on;
    fn(r);
    const after = autoKey(r);
    const moved = before.lid !== after.lid || before.key !== after.key, off = wasOn && !r.on;
    if (after.key === 'part.pitch.variety') ensureVoicer(after.lid);
    writeRamps(list, { restore: (moved || off) ? before : null, key: after.key });
  }
  function ensureVoicer(lid) {   // Voicing variety means nothing until the layer has a voicer
    const L = (cur.cfg.layers || []).find((x) => (x.id | 0) === (lid | 0));
    const set = (x) => { const t = x.part && x.part.pitch; if (t && !t.chordMode) t.chordMode = 'chords'; };
    if (L) { set(L); eachLiveLayer(L.id, set); }
  }
  // GENERATE: a few moves, by role, around each parameter's own value
  function genAutomation(layers, mode, how) {
    if (how === 'off') return [];
    const lively = how === 'lively', out = [];
    const W = (base, lo, hi, sp) => [autoPct(sp, base + lo * (lively ? 1.6 : 1)), autoPct(sp, base + hi * (lively ? 1.6 : 1))];
    const cand = [];
    (layers || []).forEach((L) => {
      const k = roleName(L), kit = isKit(L);
      const add = (key, lo, hi) => { const sp = autoSpec(key); if (sp) cand.push({ L, sp, lo, hi }); };
      if (kit) { if (lively) add('revSend', 0, 18); return; }
      if (/^(pad|drone|chords|texture|bed)$/.test(k)) { add('cutoff', -40, 0); add('revSend', -8, 18); }
      else if (/^(melody|line|arp|lead|pulse)$/.test(k)) { add('level', -18, 4); add('part.shape.lenRatio', -30, 12); add('mod.vco.depth', 0, 22); add('breath.amount', -20, 15); add('flourish.amount', -15, 25); }
      else if (k === 'piano') { if (voiceOk(L)) add('part.pitch.variety', 15, 70); add('level', -14, 4); }
      else if (k === 'bass') add('part.shape.lenRatio', -25, 8);
    });
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    const n = lively ? irand(2, 4) : irand(1, 2), used = new Set();
    for (const c of cand) {
      if (out.length >= n || used.has(c.L.id)) continue;
      used.add(c.L.id);
      const base = c.sp[0] === 'part.pitch.variety' ? 0 : autoBase(c.L, c.sp);
      const [a, b] = W(base, c.lo, c.hi, c.sp);
      if (a === b) continue;
      const id = out.length + 1;
      out.push({ id, on: true, targets: ['v2:' + (c.L.id | 0) + '.' + c.sp[0]], layerKey: 'v2:' + (c.L.id | 0), a, b, syncBars: true,
        periodBars: lively ? pick([4, 8, 8, 16]) : pick([16, 16, 32]), wave: lively ? pick(['sine', 'triangle', 'random', 'saw']) : pick(['sine', 'random']), holdBars: 0, holdMs: 0 });
      if (c.sp[0] === 'part.pitch.variety') { const t = c.L.part.pitch; if (!t.chordMode) t.chordMode = 'chords'; }
    }
    return out;
  }
  function paintAuto() {
    if (!cur || !cur.cfg || cur.comp) return;
    $('ls-auto-gen').innerHTML = segHtml([['off', 'Off'], ['gentle', 'Gentle'], ['lively', 'Lively']], autoGenPref(), 'ag');
    $('ls-auto-gen-hint').textContent = AUTO_GEN_HINT[autoGenPref()] || '';
    const ls = (cur.cfg.layers || []);
    $('ls-auto-list').innerHTML = rampsOf().map((r) => {
      const { lid, key } = autoKey(r), L = ls.find((x) => (x.id | 0) === lid), sp = autoSpec(key);
      if (!L || !sp) return '';
      const opt = (v, lab, on) => '<option value="' + v + '"' + (on ? ' selected' : '') + '>' + esc(lab) + '</option>';
      const name = L.name + ' · ' + sp[1];
      return '<div class="auto-row' + (r.on ? '' : ' off') + '" data-rid="' + r.id + '" data-name="' + esc(name) + '" style="--lc: ' + layerColor(L) + '">' +
        '<div class="auto-h"><button type="button" class="btn auto-on' + (r.on ? ' on' : '') + '" aria-pressed="' + !!r.on + '" title="' + (r.on ? 'Moving — tap to hold it at the piece’s own value' : 'Held — tap to move it') + '">' + (r.on ? 'On' : 'Off') + '</button>' +
          '<select class="sel auto-lyr" aria-label="Layer">' + ls.map((x) => opt(x.id, x.name, (x.id | 0) === lid)).join('') + '</select>' +
          '<select class="sel auto-prm" aria-label="Parameter">' + ['Sound', 'Notes', 'Rhythm'].map((g) => {
            const ps = autoParamsFor(L).filter((p) => p[5] === g);
            return ps.length ? '<optgroup label="' + g + '">' + ps.map((p) => opt(p[0], p[1], p[0] === key)).join('') + '</optgroup>' : '';
          }).join('') + '</select>' +
          '<button type="button" class="btn auto-del" aria-label="Remove this automation" title="Remove">✕</button></div>' +
        '<div class="auto-bar" aria-hidden="true"><span></span></div>' +
        '<div class="ctl"><label>Shape</label><div class="seg auto-wave" role="radiogroup" aria-label="Shape">' + segHtml(AUTO_WAVES, r.wave, 'aw') + '</div></div>' +
        '<div class="ctl"><label>Over</label><select class="sel auto-per" aria-label="Over how many bars">' + AUTO_BARS.map((n) => opt(n, n + ' bars', n === (r.periodBars | 0))).join('') + '</select></div>' +
        '<div class="ctl"><label>From</label><input type="range" class="auto-a" min="0" max="100" step="1" value="' + r.a + '" aria-label="From"><span class="val">' + autoReal(sp, r.a) + '</span></div>' +
        '<div class="ctl"><label>To</label><input type="range" class="auto-b" min="0" max="100" step="1" value="' + r.b + '" aria-label="To"><span class="val">' + autoReal(sp, r.b) + '</span></div>' +
        '</div>';
    }).join('') || '<div class="hint">Nothing moves on its own yet.</div>';
    autoVizStart();
    paintVarSums();
  }
  // the bar under each row follows its ramp while playing (Bloom's own `r._f`, 0–1 between From and To)
  let autoVizT = null;
  function autoVizStart() { if (!autoVizT && playing && rampsOf().length) autoVizT = setInterval(autoViz, 150); }
  function autoViz() {
    const rows = document.querySelectorAll('#ls-auto-list .auto-row');
    if (!playing || !rows.length || $('ls-var-box').hidden) { if (!playing || !rows.length) { clearInterval(autoVizT); autoVizT = null; } return; }
    const live = ((E && E._cfg && E._cfg.ramps) || []);
    rows.forEach((row) => {
      const r = live.find((x) => String(x.id) === row.dataset.rid), bar = row.querySelector('.auto-bar span');
      if (!bar) return;
      if (!r || !r.on || !Number.isFinite(r._f)) { bar.style.width = '0'; return; }
      const pct = r.a + r._f * (r.b - r.a);
      bar.style.width = Math.max(2, Math.min(100, pct)) + '%';
    });
  }
  function onAutoList(ev) {
    const row = ev.target.closest('.auto-row'); if (!row) return;
    const id = +row.dataset.rid, t = ev.target;
    if (ev.type === 'click') {
      if (t.closest('.auto-del')) {
        const r = rampsOf().find((x) => x.id === id), k = r && autoKey(r);
        writeRamps(rampsOf().filter((x) => x.id !== id), { restore: k, key: k && k.key });
      } else if (t.closest('.auto-on')) editRamp(id, (r) => { r.on = !r.on; });
      else { const b = t.closest('button[data-aw]'); if (b) editRamp(id, (r) => { r.wave = b.dataset.aw; }); }
      return;
    }
    if (ev.type === 'input' && t.type === 'range') {
      const sp = autoSpec(autoKey(rampsOf().find((x) => x.id === id) || {}).key); const out = t.parentNode.querySelector('.val');
      if (sp && out) out.textContent = autoReal(sp, +t.value);
      return;
    }
    if (ev.type !== 'change') return;
    if (t.classList.contains('auto-a')) editRamp(id, (r) => { r.a = +t.value; });
    else if (t.classList.contains('auto-b')) editRamp(id, (r) => { r.b = +t.value; });
    else if (t.classList.contains('auto-per')) editRamp(id, (r) => { r.periodBars = +t.value; });
    else if (t.classList.contains('auto-lyr') || t.classList.contains('auto-prm')) {
      editRamp(id, (r) => {
        const lyr = row.querySelector('.auto-lyr').value, L = (cur.cfg.layers || []).find((x) => String(x.id) === lyr); if (!L) return;
        let key = row.querySelector('.auto-prm').value;
        if (!autoParamsFor(L).some((p) => p[0] === key)) key = 'level';
        const sp = autoSpec(key), base = autoBase(L, sp);
        r.targets = ['v2:' + (L.id | 0) + '.' + key]; r.layerKey = 'v2:' + (L.id | 0);
        if (t.classList.contains('auto-prm') || key !== autoKey(r).key) { r.a = autoPct(sp, base - (sp[3] - sp[2]) * 0.2); r.b = autoPct(sp, base); }
      });
    }
  }
  function addAutomation() {
    if (!cur || !cur.cfg || cur.comp) return;
    const ls = (cur.cfg.layers || []), L = selLayer() || ls.find((x) => !isKit(x)) || ls[0]; if (!L) return;
    const sp = autoSpec('level'), base = autoBase(L, sp);
    writeRamps(rampsOf().concat([newRamp(L, 'level', autoPct(sp, base - 20), autoPct(sp, base), 8, 'sine')]), { key: 'level' });
  }
  // ── CHORDS ▸ SALT — how the chords are seasoned ───────────────────────────────
  // `meta.salt` {mode: '' | 'chordsplus' | 'monk', amount 0–100}. Two of Bloom's own
  // tools at once: the VOICING mode of every chord-playing layer (`part.pitch.chordMode`
  // — Chords+ reaches for 9ths, 11ths and 13ths; Monk adds sus and augmented, angular —
  // with `variety` = Amount: how often they are reached for), and the progression's
  // 🧂 Salt COLOURS (`prog.salt.colors`, 0–4 from Amount): passing colour chords
  // inside each chord. Off = plain stacked chords, no colours.
  const SALT_HINT = { '': 'plain chords — the triads and sevenths as written', chordsplus: 'Chords+ — 9ths, 11ths and 13ths, and colour chords passing inside each one',
    monk: 'Monk — extensions plus sus and augmented: angular, surprising' };
  function applySalt(cfg, salt) {
    const md = salt && salt.mode, amt = Math.max(0, Math.min(100, (salt && salt.amount) | 0));
    (cfg.layers || []).forEach((L) => {
      const t = L.part && L.part.pitch; if (!t || (t.kind !== 'chord' && t.kind !== 'mixed') || isKit(L)) return;
      const own = cur && cur.meta && cur.meta.vvar && Number.isFinite(cur.meta.vvar[L.id]) ? cur.meta.vvar[L.id] : null;
      if (md) { t.chordMode = md; t.variety = own != null ? own : amt; t.spread = Math.max(1, t.spread | 0); }
      else if (own != null && own > 0) { t.chordMode = 'chords'; t.variety = own; }   // its own Variation keeps the voicer
      else { delete t.chordMode; delete t.variety; }
    });
    if (cfg.prog) {
      cfg.prog.salt = Object.assign({}, cfg.prog.salt);
      const colours = md ? Math.round(amt / 100 * 4) : 0;
      if (colours > 0) cfg.prog.salt.colors = colours; else delete cfg.prog.salt.colors;
    }
  }
  function setSalt(patch) {
    if (!cur || !cur.cfg || cur.comp) return;
    cur.meta.salt = Object.assign({ mode: '', amount: 50 }, cur.meta.salt, patch);
    applySalt(cur.cfg, cur.meta.salt);
    if (playing) { try { applySalt(E.getCfg(), cur.meta.salt); } catch (e) {} }
    keepSaved(); paintSalt();
  }
  function paintSalt() {
    if (!cur || !cur.meta) return;
    const st = cur.meta.salt || { mode: '', amount: 0 };
    $('ls-salt-mode').innerHTML = [['', 'Off'], ['chordsplus', 'Chords+'], ['monk', 'Monk']].map(([id, lab]) =>
      '<button type="button" class="' + (id === (st.mode || '') ? 'sel' : '') + '" data-salt="' + id + '" role="radio" aria-checked="' + (id === (st.mode || '')) + '">' + lab + '</button>').join('');
    $('ls-salt-hint').textContent = SALT_HINT[st.mode || ''];
    $('ls-salt-amt-row').hidden = !st.mode;
    $('ls-salt-amt').value = st.amount | 0; $('ls-salt-amt-val').textContent = String(st.amount | 0);
  }
  // ── CHORDS ▸ CHANGES — one progression per section, edited one at a time ─────
  // `meta.form.secs` {A: [chords], B: […]} is the SCORE; `cfg.prog.chords` is it
  // unrolled in the form's order with each section's repeats (what the engine
  // plays). Every chord edit lands on the selected section and is unrolled again,
  // so a change to A is heard every time A comes round. Pieces made before
  // `secs` existed have it rebuilt from the unrolled list (by `lens`); a piece
  // with no form is one section, A.
  function formOf() {
    if (!cur || !cur.cfg) return null;
    const m = cur.meta, ch = cur.cfg.prog.chords || [];
    let f = m.form;
    if (!f || !f.order || !f.lens) {   // one progression: section A
      f = m.form = { order: 'A', plays: { A: 1 }, lens: { A: ch.length }, secs: { A: ch.map((c) => clone(c)) } };
    }
    if (!f.secs) {
      const secs = {}; let i = 0;
      f.order.split('').forEach((L) => { const n = f.lens[L] || 0; for (let k = 0; k < (f.plays[L] || 1); k++) { if (!secs[L]) secs[L] = ch.slice(i, i + n).map((c) => clone(c)); i += n; } });
      if (Object.values(secs).some((x) => !x || !x.length)) { m.form = null; return formOf(); }
      f.secs = secs;
    }
    if (!f.secs[selSec]) selSec = Object.keys(f.secs).sort()[0];
    return f;
  }
  function secChords() { const f = formOf(); return f ? f.secs[selSec] : (cur.cfg.prog.chords || []); }
  // the form → the chords the engine plays (and the names and counts that describe it)
  function commitForm(bpc) {
    const f = formOf(), k = keyOf(cur.cfg), out = [];
    f.order = f.order.split('').filter((L) => f.secs[L]).join('') || Object.keys(f.secs).sort()[0];
    f.order.split('').forEach((L) => { for (let n = 0; n < (f.plays[L] || 1); n++) f.secs[L].forEach((c) => out.push(clone(c))); });
    f.lens = {}; f.names = {}; Object.keys(f.secs).forEach((L) => { f.lens[L] = f.secs[L].length; f.names[L] = f.secs[L].map((c) => romanOne(c, k)).join('–'); });
    applyProg(out, bpc);
    if (f.order.length > 1 || Object.keys(f.secs).length > 1) { cur.meta.prog = formLabel(f); paint(); }
  }
  function commitSec(chords, bpc) { const f = formOf(); f.secs[selSec] = chords.map((c) => clone(c)); commitForm(bpc); }
  // ── CHORDS ▸ CADENCE — how long each chord is held (Bloom's word, Bloom's shapes)
  // A FEEL lays a shape of chord lengths over the selected changes, drawn by
  // Bloom's own `_ambCadGen` (Flat / Anchor / Breath / Drive / Scatter), in units
  // of the piece's Default length — so Flat is every chord at the default. 🎲
  // draws the same feel again. The feel is remembered per section
  // (`form.cad`); a hand edit to one chord's Length makes it Custom.
  const CAD_FEELS = [['even', 'Flat', 'every chord the same length'], ['anchor', 'Anchor', 'lean on the first chord, then move'],
    ['breath', 'Breath', 'long, short, long, short'], ['drive', 'Drive', 'short chords running into a hold'], ['scatter', 'Scatter', 'free — any length']];
  function cadLens(n, feel) {
    const unit = Math.max(0.5, cur.cfg.barsPerChord || 1);
    let raw = null;
    try { if (typeof _ambCadGen === 'function') raw = _ambCadGen(n, feel, irand(1, 1e9)); } catch (e) { raw = null; }
    if (!raw || raw.length !== n) raw = new Array(n).fill(1);
    return raw.map((v) => Math.max(0.5, Math.round(v * unit * 2) / 2));   // whole and half bars only
  }
  function applyCad(feel) {
    const f = formOf(); if (!f) return;
    const ch = secChords().slice();
    const lens = cadLens(ch.length, feel), unit = cur.cfg.barsPerChord || 1;
    const out = ch.map((c, i) => { const x = Object.assign({}, c); if (lens[i] === unit) delete x.bars; else x.bars = lens[i]; return x; });
    f.cad = Object.assign({}, f.cad, { [selSec]: feel });
    commitSec(out);
  }
  function paintCad() {
    const f = formOf(); if (!f) return;
    const ch = secChords(), unit = cur.cfg.barsPerChord || 1, lens = ch.map((c) => (c.bars > 0 ? c.bars : unit));
    const flat = lens.every((x) => x === lens[0]);
    let feel = (f.cad && f.cad[selSec]) || (flat ? 'even' : null);
    if (feel === 'even' && !flat) feel = null;
    $('ls-cad-feel').innerHTML = CAD_FEELS.map(([id, lab]) => '<button type="button" class="' + (id === feel ? 'sel' : '') + '" data-cf="' + id + '" role="radio" aria-checked="' + (id === feel) + '">' + lab + '</button>').join('') +
      '<button type="button" data-cf="roll" title="The same feel, a new shape">🎲</button>';
    const fmt = (b) => (b === 0.5 ? '½' : String(b).replace('.5', '½'));
    const tot = lens.reduce((t, x) => t + x, 0);
    $('ls-cad-hint').textContent = (feel ? CAD_FEELS.find((x) => x[0] === feel)[2] : 'your own lengths') + ' — ' + lens.map(fmt).join(' · ') + ' = ' + fmt(tot) + (tot === 1 ? ' bar' : ' bars');
  }
  function paintSecs() {
    const f = formOf(); if (!f) return;
    const letters = Object.keys(f.secs).sort(), multi = letters.length > 1 || f.order.length > 1;
    $('ls-sec-tabs').innerHTML = letters.map((L) => '<button type="button" style="--fc:var(--ch' + L + ')" class="' + (L === selSec ? 'sel' : '') + '" data-sec="' + L + '" role="tab" aria-selected="' + (L === selSec) + '">' + L + '</button>').join('') +
      (letters.length < 4 ? '<button type="button" data-sec="+" title="Add a new set of changes">＋ Add</button>' : '');
    $('ls-sec-hint').textContent = multi
      ? 'editing ' + selSec + ' (' + f.secs[selSec].length + ' chords) — plays ' + formLabel(f)
      : 'one set of changes — ＋ Add another to make a form like A A B A';
    $('ls-sec-form').hidden = !multi;
    if (!multi) return;
    if (document.activeElement !== $('ls-sec-order')) $('ls-sec-order').value = f.order;
    $('ls-sec-plays-l').textContent = selSec + ' plays';
    $('ls-sec-plays').innerHTML = [1, 2, 3, 4].map((k) => '<option value="' + k + '"' + (k === (f.plays[selSec] || 1) ? ' selected' : '') + '>' + (k === 1 ? 'once' : k + ' times round') + ' each time</option>').join('');
    $('ls-sec-del').textContent = '✕ Remove ' + selSec;
    $('ls-sec-del').disabled = letters.length < 2;
  }
  function onSecTab(ev) {
    const b = ev.target.closest('button[data-sec]'); if (!b || !cur) return;
    const f = formOf(); if (!f) return;
    if (b.dataset.sec !== '+') { selSec = b.dataset.sec; selChord = 0; paintProg(); return; }
    const L = 'ABCD'.split('').find((x) => !f.secs[x]); if (!L) return;
    if (!playing) setEngineCfg(clone(cur.cfg));   // the generators read the key from the engine's config
    const m = cur.meta;
    f.secs[L] = sectionProg(m.mode, m.length, { mood: m.mood }, true, Object.values(f.secs));
    f.plays[L] = 1; f.order += L; selSec = L; selChord = 0;
    commitForm();
    toast('Added changes ' + L + ': ' + f.secs[L].map((c) => chordName(c)).join(' → '));
  }
  function onSecDel() {
    const f = formOf(); if (!f || Object.keys(f.secs).length < 2) return;
    const L = selSec, was = clone(f);
    delete f.secs[L]; delete f.plays[L];
    f.order = f.order.split('').filter((x) => x !== L).join('');
    // a section's own versions of layers (Variation ▸ Sections) go with it
    const twins = (cur.meta.twins || {}), drop = Object.keys(twins).filter((id) => (cur.meta.secs || {})[id] === L);
    if (drop.length) { cur.cfg.layers = (cur.cfg.layers || []).filter((x) => !drop.includes(String(x.id))); drop.forEach((id) => { delete twins[id]; delete cur.meta.secs[id]; }); if (playing) { try { const lc = E.getCfg(); lc.layers = (lc.layers || []).filter((x) => !drop.includes(String(x.id))); _ambSyncModsSoon(E); } catch (e) {} } }
    selSec = Object.keys(f.secs).sort()[0]; selChord = 0;
    commitForm();
    toast('Removed changes ' + L, 'Undo', () => { if (!cur || cur.meta.form !== f) return; cur.meta.form = was; selSec = L; commitForm(); });
  }
  function onProgClick(ev) {
    if (!cur || !cur.cfg) return;
    const chords = secChords().slice();
    const chip = ev.target.closest('button[data-ci]');
    if (chip) { selChord = +chip.dataset.ci; paintProg(); return; }
    const b = ev.target.closest('button[data-p]'); if (!b) return;
    const i = selChord, a = b.dataset.p;
    if (a === 'left' && i > 0) { [chords[i - 1], chords[i]] = [chords[i], chords[i - 1]]; selChord = i - 1; }
    else if (a === 'right' && i < chords.length - 1) { [chords[i + 1], chords[i]] = [chords[i], chords[i + 1]]; selChord = i + 1; }
    else if (a === 'dup' && chords.length < 16) { chords.splice(i + 1, 0, chords[i]); selChord = i + 1; }
    else if (a === 'del' && chords.length > 1) { chords.splice(i, 1); selChord = Math.max(0, i - 1); }
    else if (a === 'build') {
      const c0 = chords[i];
      openChordBuilder({ chord: c0, title: 'Chord ' + (i + 1) + ' of ' + selSec,
        onSave: (c) => { const ch2 = secChords().slice(); ch2[i] = Object.assign({ root: c.root, intervals: c.intervals.slice() }, c.bars > 0 ? { bars: c.bars } : {}); commitSec(ch2); },
        onDelete: chords.length > 1 ? () => { const ch2 = secChords().slice(); ch2.splice(i, 1); selChord = Math.max(0, i - 1); commitSec(ch2); } : null });
      return;
    }
    else if (a === 'roll') { rerollChords(true); return;
    } else return;
    commitSec(chords);
  }
  // Tap a layer to select it; under the chips, its Mute and Bloom's FX suite.
  // Same fields, ranges and words as the Bloom layer card's Mix and FX
  // (18-layer-v2), written onto the piece AND the playing copy, then pushed live
  // the way the card pushes them (`_ambApplyLayerFx` / `_ambApplyLayerPan` /
  // `_ambApplyEq`, the level gain). Switching an effect in or out rebuilds the
  // chain (`_ambSyncModsSoon`), as the engine's own sync does.
  const DELAY_SYNCS = [['', 'free (ms)'], ['1/4', '1/4'], ['1/4T', '1/4T'], ['1/8.', '1/8.'], ['1/8', '1/8'], ['1/8T', '1/8T'], ['1/16.', '1/16.'], ['1/16', '1/16'], ['1/16T', '1/16T']];
  const PECHO_SYNCS = [['', 'free (ms)'], ['1/4', '1/4'], ['1/8', '1/8'], ['1/8T', '1/8T'], ['1/16', '1/16'], ['1/16T', '1/16T']];
  const DIST_OPTS = [['', 'Classic'], ['overdrive', 'Overdrive'], ['fuzz', 'Fuzz'], ['fold', 'Wavefold'], ['crush', 'Crush']];
  const GLITCH_OPTS = [['grain', 'Grain'], ['repeat', 'Repeat'], ['tapestop', 'Tape stop'], ['reverse', 'Reverse']];
  const sl = (f, lab, lo, hi, def, hint, unit) => ({ t: 'sl', f, lab, lo, hi, def, hint, unit: unit || '' });
  const sel = (f, lab, opts, def) => ({ t: 'sel', f, lab, opts, def });
  const tog = (f, lab, onTxt, hint) => ({ t: 'tog', f, lab, onTxt, hint });
  const FX_TABS = [
    { k: 'mix', lab: 'Mix', rows: [sl('level', 'Level', 0, 100, 70, 'in the mix'), sl('revSend', 'Reverb', 0, 100, 0, 'send to the shared reverb')] },
    { k: 'filter', lab: 'Filter', rows: [sl('cutoff', 'Filter', 0, 100, 100, 'cutoff — 100 is fully open'), sl('reso', 'Resonance', 0, 100, 0, 'filter peak')] },
    { k: 'eq', lab: 'EQ', rows: [sl('eq.low', 'EQ low', -24, 24, 0, '', ' dB'), sl('eq.mid', 'EQ mid', -24, 24, 0, '', ' dB'), sl('eq.high', 'EQ high', -24, 24, 0, '', ' dB')] },
    { k: 'delay', lab: 'Delay', lit: 'delay.mix', rows: [sl('delay.mix', 'Delay', 0, 100, 0, 'wet amount'), sl('delay.timeMs', 'Delay time', 20, 1500, 300, 'Sync overrides', ' ms'),
      sel('delay.sync', 'Delay sync', DELAY_SYNCS, ''), sl('delay.feedback', 'Delay fb', 0, 95, 35, 'repeats'), tog('delay.ping', 'Ping-pong', 'On — bounce L/R', 'echoes alternate sides'),
      sl('delay.spread', 'Delay width', 0, 100, 0, 'mono → wide'),
      sl('delay.fxDamp', 'Repeat dark', 0, 100, 0, 'each echo duller than the last — tape-style'), sl('delay.fxDrive', 'Repeat grit', 0, 100, 0, 'each echo a little more saturated')] },
    { k: 'dist', lab: 'Drive', lit: 'dist.mix', rows: [sl('dist.mix', 'Drive', 0, 100, 0, 'wet amount'), sel('dist.flavor', 'Drive type', DIST_OPTS, ''), sl('dist.amount', 'Drive amt', 0, 100, 40, 'how hard'),
      sl('dist.focus', 'Focus', 0, 100, 0, 'full range → highs only'), sl('dist.tone', 'Drive tone', 0, 100, 50, 'dark ← flat → bright')] },
    { k: 'chorus', lab: 'Chorus', lit: 'chorus.mix', rows: [sl('chorus.mix', 'Chorus', 0, 100, 0, 'wet amount'), sl('chorus.depth', 'Chorus depth', 0, 100, 50, 'subtle → deep'), sl('chorus.rate', 'Chorus rate', 0, 100, 30, 'slow → fast')] },
    { k: 'phaser', lab: 'Phaser', lit: 'phaser.mix', rows: [sl('phaser.mix', 'Phaser', 0, 100, 0, 'wet amount'), sl('phaser.depth', 'Phaser depth', 0, 100, 50, 'narrow → wide'), sl('phaser.rate', 'Phaser rate', 0, 100, 30, 'slow → fast')] },
    { k: 'autopan', lab: 'Auto-pan', lit: 'autopan.mix', rows: [sl('autopan.mix', 'Auto-pan', 0, 100, 0, 'wet amount'), sl('autopan.depth', 'Pan depth', 0, 100, 100, 'centre → full L↔R'), sl('autopan.rate', 'Pan rate', 0, 100, 30, 'slow → fast')] },
    { k: 'glitch', lab: 'Glitch', lit: 'glitch.mix', rows: [sl('glitch.mix', 'Glitch', 0, 100, 0, 'wet amount'), sel('glitch.mode', 'Glitch as', GLITCH_OPTS, 'grain'), sl('glitch.sizeMs', 'Glitch size', 5, 900, 80, 'per grain/slice', ' ms'),
      sl('glitch.rate', 'Glitch rate', 1, 100, 25, 'meaning depends on the type'), sl('glitch.jitter', 'Scatter', 0, 100, 40, 'how far back grains reach'), sl('glitch.pitch', 'Glitch pitch', 0, 24, 0, '± semitones per grain')] },
    { k: 'pecho', lab: 'Pitch echo', lit: 'pecho.on', rows: [tog('pecho.on', 'Pitch echo', 'On — echoing', 'pitched repeats of each note'), sl('pecho.timeMs', 'Echo time', 20, 4000, 300, 'Sync overrides', ' ms'),
      sel('pecho.sync', 'Echo sync', PECHO_SYNCS, ''), sl('pecho.repeats', 'Repeats', 1, 12, 3, 'echoes per note'), sl('pecho.step', 'Echo step', -7, 7, 2, 'scale degrees per echo'),
      sl('pecho.feedback', 'Echo decay', 0, 100, 65, 'each echo vs the last'), sl('pecho.spread', 'Echo width', 0, 100, 0, 'echoes alternate sides')] },
    { k: 'chop', lab: 'Chop', lit: 'tg.on', rows: [tog('tg.on', 'Chop', 'On — chopping', 'bar-synced gate'), sl('tg.depth', 'Chop depth', 0, 100, 100, '% cut'),
      sl('tg.edge', 'Chop edge', 0, 60, 6, 'softening', ' ms'), sl('tg.width', 'Width', 10, 100, 100, '% of each step that sounds')] },
  ];
  // the Edit ▾ dropdown's groups
  const FX_GROUPS = [['Mix & tone', ['mix', 'filter', 'eq']], ['Echoes', ['delay', 'pecho']],
    ['Colour', ['dist', 'chorus', 'phaser']], ['Movement', ['autopan', 'chop', 'glitch']]];
  // ── FLUX — how fast a layer's notes renew as it repeats (`L.chg`) ────────
  // Lessen's name for Bloom's per-layer change setting (Bloom's own surface keeps
  // its words). Two dials underneath: FLUX RATE = `chg.ev`, how often the notes
  // are re-decided (0 never, 1 every pass, N every N) and FLUX AMOUNT =
  // `chg.am`, how much of the material a change touches (absent = 100%).
  // Still / Slow / Fast are presets over the two.
  // NO `chg` AT ALL IS STILL: the engine's one reader (`chgAt`) returns no clock
  // without it, and its every-4 default applies only INSIDE an existing `chg`.
  // So Slow writes `ev: 4` explicitly — V3's Evolves deletes the keys, and an
  // emptied `chg` is normalized away, which plays as Still under an "every 4
  // passes" hint. Read once per pass by the engine: an edit is heard next pass.
  const CHG = [
    { id: 'hold', lab: 'Still' },
    { id: 'ev', lab: 'Slow' },
    { id: 'rest', lab: 'Fast' },
  ];
  // short, so they fit a phone — the hint under Flux spells the setting out
  const RATES = [[0, 'Never'], [1, 'Every pass'], [2, 'Every 2'], [3, 'Every 3'], [4, 'Every 4'],
    [6, 'Every 6'], [8, 'Every 8'], [12, 'Every 12'], [16, 'Every 16']];
  const rateOf = (L) => { if (!(L && L.chg)) return 0; const ev = L.chg.ev; return Number.isFinite(ev) ? ev : 4; };
  const amtOf = (L) => { const am = L && L.chg && L.chg.am; return Number.isFinite(am) ? am : 100; };
  const chgOf = (L) => {
    const r = rateOf(L), a = amtOf(L);
    if (r === 0 || a === 0) return 'hold';
    if (r === 1 && a === 100) return 'rest';
    if (r === 4 && a === 100) return 'ev';
    return null;   // a custom rate / amount — no preset lit
  };
  function fluxHint(L) {
    const r = rateOf(L), a = amtOf(L);
    if (r === 0 || amtOf(L) === 0) return 'same notes every pass';
    const when = r === 1 ? 'every pass' : 'every ' + r + ' passes';
    return 'new notes ' + when + (a < 100 ? ', about ' + a + '% of them each time' : '');
  }
  function writeChg(L, id) {
    const c = Object.assign({}, L.chg);
    if (id === 'hold') { c.ev = 0; delete c.am; }
    else if (id === 'rest') { c.ev = 1; c.am = 100; }
    else { c.ev = 4; c.am = 100; }
    if (Object.keys(c).length) L.chg = c; else delete L.chg;
  }
  function writeChgField(L, k, v) {
    const c = Object.assign({}, L.chg);
    c[k] = v;
    L.chg = c;
  }
  function getPath(o, f) { return f.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o); }
  function setPath(o, f, v) { const ks = f.split('.'), last = ks.pop(); let a = o; ks.forEach((k) => { if (!a[k] || typeof a[k] !== 'object') a[k] = {}; a = a[k]; }); a[last] = v; }
  const valOf = (L, r) => { const v = getPath(L, r.f); return (v === undefined || v === null || v === '') ? r.def : v; };
  const isLit = (L, tab) => { if (!tab.lit) return false; const v = getPath(L, tab.lit); return tab.lit.endsWith('.on') ? !!v : (+v || 0) > 0; };

  let selId = null, selTab = 'mix';
  function selLayer() { return ((cur && cur.cfg.layers) || []).find((x) => String(x.id) === String(selId)) || null; }

  const MAX_LAYERS = 10;   // ＋ Add layer stops here
  // each role its colour — Bloops' Generate-sheet colours, plus Melody and Drone
  const ROLE_COL = { bass: '#60a5fa', line: '#f472b6', arp: '#fb923c', pulse: '#a3e635', chords: '#e879f9', beat: '#f87171',
    ambience: '#d6b98c', melody: '#facc15', drone: '#2dd4bf', loop: '#cbd5e1' };
  function layerColor(L) { return ROLE_COL[String((L && L.name) || '').split(' ')[0].toLowerCase()] || 'var(--dim)'; }
  function paintLayers() {
    const host = $('ls-layers');
    const ls = (cur && cur.cfg && cur.cfg.layers) || [];
    if (cur && cur.comp) {
      host.innerHTML = '<div class="snap-row"><span class="hint">A composite has no layers of its own — its parts, their bars and whether they are 🔒 snapshots or 🔗 live are edited in Combine Pieces.</span>' +
        '<button type="button" class="btn" data-a="editcomp">✎ Edit in Combine Pieces</button></div>';
      $('ls-ed').hidden = true; return;
    }
    if (!ls.length) { host.innerHTML = '<span class="hint">Generate a piece to see its layers.</span>'; $('ls-ed').hidden = true; return; }
    if (!selLayer()) selId = ls[0].id;
    // GROUPS: a layer's section versions (Variation ▸ Sections) and the Fill sit INSIDE
    // their instrument's chip as small parts — one instrument that changes by section
    const twins = metaMap('twins'), fid = cur.meta.fillId;
    const mainBeat = fid != null ? ls.find((x) => isKit(x) && String(x.id) !== String(fid)) : null;
    const parentOf = (L) => (twins[L.id] != null ? String(twins[L.id]) : (mainBeat && String(L.id) === String(fid) ? String(mainBeat.id) : null));
    const kids = {}; ls.forEach((L) => { const p = parentOf(L); if (p && ls.some((x) => String(x.id) === p)) (kids[p] = kids[p] || []).push(L); });
    const partLab = (L, base) => (String(L.id) === String(fid) ? 'Fill' : base && String(L.id) === String(base.id) && isKit(L) && (kids[L.id] || []).some((k) => String(k.id) === String(fid)) ? 'Beat'
      : (secsOf(L) || formLetters().filter((x) => !(kids[L.id] || []).some((k) => (secsOf(k) || '').includes(x))).join('') || 'all').split('').join(' '));
    host.innerHTML = ls.filter((L) => { const p = parentOf(L); return !(p && kids[p]); }).map((L) => {
      const ks = kids[L.id];
      if (ks && ks.length) {
        const ids = [L].concat(ks), isSel = ids.some((x) => String(x.id) === String(selId)), on = L.on !== false, inst = soundLabel(L);
        return '<div class="btn lyr lyr-grp' + (isSel ? ' sel' : '') + (on ? '' : ' muted') + '" style="--lc:' + layerColor(L) + '" data-ids="' + ids.map((x) => esc(x.id)).join(',') + '">' +
          '<button type="button" class="lyr-main" data-lid="' + esc(L.id) + '" aria-pressed="' + (String(L.id) === String(selId)) + '"><span class="lyr-n">' + (on ? '' : '🔇 ') + (L.solo ? '🎧 ' : '') + esc(L.name) + '</span>' +
          (inst ? '<span class="lyr-i">' + esc(inst) + '</span>' : '') + '</button><span class="lyr-parts">' +
          ids.map((x) => '<button type="button" class="lyr-part' + (String(x.id) === String(selId) ? ' sel' : '') + '" data-lid="' + esc(x.id) + '" title="' + esc(x.name + ' — ' + (String(x.id) === String(fid) ? 'plays the fills' : 'tap to edit this version')) + '">' + esc(partLab(x, L)) + '</button>').join('') +
          '</span></div>';
      }
      return chipHtml(L);
    }).join('') + (ls.length < MAX_LAYERS
      ? '<button type="button" class="btn lyr lyr-add" data-a="addlayer" title="Add a layer — a new one of any kind, or one you saved"><span class="lyr-n">＋ Add layer</span></button>' : '');
    paintRests();
    paintEditor();
  }
  function chipHtml(L) {
    {
      const on = L.on !== false, inst = soundLabel(L), isSel = String(L.id) === String(selId);
      // muted: struck through · soloed: 🎧 · silenced by another layer's solo: dimmed
      const quiet = on && !audible(L);
      const rest = !!brk.resting[L.id];
      return '<button type="button" class="btn lyr' + (isSel ? ' sel' : '') + (on ? '' : ' muted') + (quiet ? ' quiet' : '') + (rest ? ' resting' : '') + '" style="--lc:' + layerColor(L) + '" data-lid="' + esc(L.id) + '" aria-pressed="' + isSel + '"' + (rest ? ' title="Taking a break — back at the next phrase"' : '') + '>' +
        '<span class="lyr-n">' + (on ? '' : '🔇 ') + (L.solo ? '🎧 ' : '') + esc(L.name) + '</span>' + (inst ? '<span class="lyr-i">' + esc(inst) + '</span>' : '') + '</button>';
    }
  }
  function paintEditor() {
    const L = selLayer(), ed = $('ls-ed');
    if (!L) { ed.hidden = true; return; }
    ed.hidden = false;
    $('ls-ed-name').textContent = L.name;
    $('ls-ed-name').style.color = layerColor(L);
    ed.style.setProperty('--lc', layerColor(L));   // the outline below the chips follows the selected layer
    $('ls-ed-inst').textContent = soundLabel(L);
    const on = L.on !== false;
    $('ls-ed-mute').textContent = on ? '🔇 Mute' : '🔊 Unmute';
    $('ls-ed-solo').textContent = L.solo ? '🎧 Unsolo' : '🎧 Solo';
    $('ls-ed-solo').classList.toggle('live', !!L.solo);
    $('ls-ed-solo').setAttribute('aria-pressed', String(!!L.solo));
    $('ls-ed-mute').classList.toggle('live', !on);
    $('ls-ed-tone-l').textContent = isKit(L) ? 'Drum kit' : isLoop(L) ? 'Recording' : 'Instrument';
    $('ls-ed-tone').innerHTML = instOptions(L);
    const an = !isKit(L) && !isLoop(L) && isAnalog(L.instrument && L.instrument.tone);
    $('ls-an-res-row').hidden = !an; $('ls-an-bri-row').hidden = !an;
    if (an) {
      const a = analogOf(L);
      $('ls-an-res').value = a.k; $('ls-an-res-val').textContent = a.k.toFixed(1);
      $('ls-an-bri').value = Math.round(a.b * 100); $('ls-an-bri-val').textContent = String(Math.round(a.b * 100));
    }
    const pt = !isKit(L) && !isLoop(L) && patchOf(L.instrument && L.instrument.tone);
    $('ls-vib-amt-row').hidden = isKit(L) || an || !pt;   // samples / plain synths have no vibrato setting — no row at all
    $('ls-vib-rate-row').hidden = !pt;
    const vAmt = $('ls-vib-amt');
    vAmt.disabled = !pt;
    if (pt) {
      const v = vibOf(L), own = vibOfPatch(pt);
      vAmt.value = v.amount; $('ls-vib-amt-val').textContent = v.amount ? String(v.amount) : 'Off';
      $('ls-vib-rate').value = v.rate; $('ls-vib-rate-val').textContent = v.rate.toFixed(1) + ' Hz';
      $('ls-vib-rate').disabled = !v.amount;
      $('ls-vib-rate-row').classList.toggle('off', !v.amount);
      $('ls-vib-hint').textContent = own.amount ? 'this sound’s own vibrato is ' + own.amount + ' at ' + own.rate.toFixed(1) + ' Hz' : 'this sound has no vibrato of its own — slide to add some';
    } else { $('ls-vib-amt-val').textContent = '—'; $('ls-vib-hint').textContent = 'plain synths and samples have no vibrato setting — pick a patch sound to get one'; }
    const drone = isDrone(L);
    $('ls-ed-motion-row').hidden = !drone;
    if (drone) {
      const mo = motionOf(L);
      $('ls-ed-motion').innerHTML = MOTION.map((m) => '<button type="button" class="' + (m.id === mo ? 'sel' : '') + '" data-motion="' + m.id + '" role="radio" aria-checked="' + (m.id === mo) + '">' + m.lab + '</button>').join('');
      $('ls-ed-motion-hint').textContent = MOTION.find((m) => m.id === mo).hint;
    }
    const restV = Math.round(+L.restProb || 0);
    $('ls-ed-rest').value = restV; $('ls-ed-rest-val').textContent = restV + '%';
    const lenOk = !isDrone(L) && !isKit(L) && L.part && L.part.shape;
    $('ls-ed-len-row').hidden = !lenOk;
    // on a chord comp the length is its SUSTAIN: a stab, or ringing to the next hit
    const compL = isComp(L);
    $('ls-ed-len-l').textContent = compL ? 'Sustain' : 'Note length';
    $('ls-ed-len-hint').textContent = compL ? 'a short stab ← → rings until the next hit' : 'short and detached ← → long and joined';
    paintHits(L);
    if (lenOk) { const lr = Math.round(+L.part.shape.lenRatio || 100); $('ls-ed-len').value = lr; $('ls-ed-len-val').textContent = lr + '%'; }
    paintStereo(L);
    paintOctave(L);
    const dv = dynOf(L);
    $('ls-ed-dyn').value = dv; $('ls-ed-dyn-val').textContent = dv ? String(dv) : 'Even';
    paintShape(L);
    paintEnv(L);
    paintMod(L);
    paintPhrase(L);
    paintVoicing(L);
    paintPoly(L);
    paintRep(L);
    paintSteer();
    paintBeatGrid(L);
    // the bass's Figure (Generate draws one; this picks it)
    const figOk = roleName(L) === 'bass' && !isKit(L) && !isDrone(L) && L.part && L.part.rhythm && L.part.rhythm.kind !== 'ground';
    $('ls-ed-fig-row').hidden = !figOk;
    if (figOk) {
      const fid = bassFigOf(L);
      $('ls-ed-fig').innerHTML = (fid ? '' : '<option value="" selected>Your own (edited)</option>') +
        Object.keys(BASS_FIGS).map((k) => '<option value="' + k + '"' + (k === fid ? ' selected' : '') + '>' + esc(BASS_FIGS[k].lab) + '</option>').join('');
    }
    const bo = breakOf(L);
    $('ls-ed-brk').value = bo; $('ls-ed-brk-val').textContent = bo ? bo + '%' : 'Off';
    $('ls-ed-brk-hint').textContent = bo ? 'the chance it sits out each 4-bar phrase (for one or two) — never more than half the layers at once'
      : 'plays all the way through';
    const chg = chgOf(L);
    $('ls-ed-chg').innerHTML = CHG.map((c) => '<button type="button" class="' + (c.id === chg ? 'sel' : '') + '" data-chg="' + c.id +
      '" role="radio" aria-checked="' + (c.id === chg) + '">' + c.lab + '</button>').join('');
    $('ls-ed-chg-hint').textContent = fluxHint(L);
    const rate = rateOf(L);
    $('ls-ed-rate').innerHTML = RATES.map(([n, lab]) => '<option value="' + n + '"' + (n === rate ? ' selected' : '') + '>' + lab + '</option>').join('');
    $('ls-ed-amt').value = amtOf(L); $('ls-ed-amt').disabled = rate === 0;
    $('ls-ed-amt-val').textContent = amtOf(L) + '%';
    $('ls-ed-amt-row').classList.toggle('off', rate === 0);
    // the collapsed sections' one-line summaries
    const tone = L.instrument && L.instrument.tone;
    const soundName = isKit(L) ? ((kitList().find((k) => k[0] === ((L.instrument && L.instrument.kit) || 'synth')) || [, 'Synth kit'])[1])
      : (isAnalog(tone) ? 'Analog' : (patchName(tone) || tone || 'Default'));
    const vibBit = isAnalog(tone) ? ' · res ' + analogOf(L).k.toFixed(1) : (patchOf(tone) ? (vibOf(L).amount ? ' · vibrato ' + vibOf(L).amount : ' · no vibrato') : '');
    $('ls-sum-sound').textContent = soundName + vibBit + ' · ' + stereoLabel(L);
    $('ls-sum-notes').textContent = 'rests ' + Math.round(+L.restProb || 0) + '%' +
      (!isDrone(L) && !isKit(L) && L.part && L.part.shape ? ' · length ' + Math.round(+L.part.shape.lenRatio || 100) + '%' : '') +
      (isDrone(L) ? ' · ' + (MOTION.find((m) => m.id === motionOf(L)) || MOTION[0]).lab : '') +
      (shapeOk(L) ? ' · ' + gridLabel(L) + ' · busy ' + busyOf(L) + '%' : '');
    paintFxPicker();
    const tab = FX_TABS.find((t) => t.k === selTab) || FX_TABS[0];
    $('ls-ed-body').innerHTML = tab.rows.map((r) => rowHtml(L, r)).join('');
    paintVar();   // the Variation tab shows this layer too
  }
  // ── NOTES & RHYTHM ▸ REPETITION — how long a line runs before it comes round ──
  // A line's figure is its PART, and the part loops: so how much a melody repeats
  // is how long its part is. Low = a 1- or 2-bar figure said again and again; high =
  // it runs 4, 8 bars, or the whole chord cycle before anything recurs. Generated
  // lines were the whole cycle (8–64 bars) and never repeated at all. Melody, Line
  // and Arp, while their part is generated (a Developed motif is its own repeat).
  // `meta.rep` {layer id: 0–100}; Flux still decides how often even a repeated
  // figure is renewed.
  const REP_STEPS = [[0, 1], [20, 2], [40, 4], [60, 8], [80, 0]];   // [from value, bars] — 0 = the whole cycle
  function repBars(v, cfgOrCyc) {
    let b = 1; REP_STEPS.forEach(([from, bars]) => { if (v >= from) b = bars; });
    const cyc = typeof cfgOrCyc === 'number' ? cfgOrCyc : cycleOf(cfgOrCyc);
    return b || Math.max(1, Math.min(64, cyc || 8));
  }
  const repOk = (L) => !!L && !isKit(L) && DEV_ROLES.includes(roleName(L)) && !!(L.part && L.part.kind === 'live') && !isDrone(L);
  function repOf(L) {
    const m = cur && cur.meta && cur.meta.rep; if (m && Number.isFinite(m[L.id])) return m[L.id];
    const b = +L.part.bars || 1, cyc = cycleOf(cur.cfg);
    return b >= cyc ? 90 : b >= 8 ? 70 : b >= 4 ? 50 : b >= 2 ? 30 : 10;
  }
  function writeRep(L, v, cfgOrCyc) { L.part.bars = repBars(v, cfgOrCyc); delete L.partFor; }
  function paintRep(L) {
    $('ls-ed-rep-row').hidden = true;   // REPETITION LIVES IN Variation ▸ Repeats now (one place for it)
    const ok = repOk(L); if (!ok) return;
    const v = repOf(L), b = repBars(v, cur.cfg), whole = b >= cycleOf(cur.cfg);
    $('ls-ed-rep').value = v; $('ls-ed-rep-val').textContent = String(v);
    $('ls-ed-rep-hint').textContent = (whole ? 'keeps changing for the whole ' + cycleOf(cur.cfg) + '-bar cycle before anything repeats'
      : 'repeats a ' + b + (b === 1 ? '-bar' : '-bar') + ' figure') + ' — low repeats more, high keeps changing';
  }
  // ── STEER — one-step nudges, for the whole piece or one layer ─────────────────
  // Each pair moves one quality a step, through the controls that already exist
  // (so the result is visible — and editable — in its own place):
  //   busy  — how many grid steps play (Busy), the rests; a drum's hats
  //   tone  — the layer filter, then the top of its EQ
  //   dyn   — Dynamics            space — reverb send     width — stereo
  //   reg   — an octave            vary  — Repetition and Flux
  //   tempo — the piece only
  // Heard while playing (`applyField` pushes the sound, the rest is read per pass),
  // saved like any edit, and every tap can be undone from its toast.
  const STEER = [['busy', 'Sparser', 'Busier'], ['tone', 'Mellower', 'Brighter'], ['dyn', 'Even', 'Punchier'], ['space', 'Drier', 'Wetter'],
    ['width', 'Narrower', 'Wider'], ['reg', 'Lower', 'Higher'], ['vary', 'Repeat', 'Vary'], ['tempo', 'Slower', 'Faster']];
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // can this layer move this way at all? (a disabled button says why by being disabled)
  function steerOk(L, ax) {
    if (!L || !L.part) return false;
    if (ax === 'busy') return isKit(L) || (!isDrone(L) && !!L.part.rhythm && (L.part.rhythm.kind === 'euclid' || L.part.rhythm.kind === 'pulse'));
    if (ax === 'reg') return !isKit(L);
    if (ax === 'vary') return !isKit(L);
    return ax !== 'tempo';
  }
  // both copies of the layer (the piece's and the sounding one), for the fields read per pass
  function bothCopies(L, fn) { fn(L); eachLiveLayer(L.id, fn); }
  function steerLayer(L, ax, d) {
    if (!steerOk(L, ax)) return false;
    if (ax === 'busy') {
      if (isKit(L)) {
        const rows = kitCells(L), hat = rows[2], on = hat.filter(Boolean).length;
        const target = d > 0 ? (on < 4 ? [0, 4, 8, 12] : on < 8 ? [0, 2, 4, 6, 8, 10, 12, 14] : [...Array(16).keys()])
          : (on > 8 ? [0, 2, 4, 6, 8, 10, 12, 14] : on > 4 ? [0, 4, 8, 12] : on > 2 ? [0, 8] : []);
        rows[2] = new Array(16).fill(0); target.forEach((i) => { rows[2][i] = 1; });
        bothCopies(L, (x) => writeKitCells(x, rows));
      } else {
        const r0 = L.part.rhythm, steps = r0.kind === 'euclid' ? (r0.steps | 0) : Math.max(2, r0.n | 0 || 8);
        const pul = r0.kind === 'euclid' ? (r0.pulses | 0) : steps;
        let np = clampN(Math.round(pul * (d > 0 ? 1.34 : 0.72)), 1, steps);
        if (np === pul) np = clampN(pul + d, 1, steps);
        bothCopies(L, (x) => { const r = asEuclid(x); r.pulses = Math.min(np, r.steps | 0); x.restProb = clampN(Math.round((+x.restProb || 0) - 6 * d), 0, 80); });
        if (d > 0 && np >= steps && steps < 16) { const g = gridOf(L) || 8; bothCopies(L, (x) => writeGrid(x, Math.min(16, g * 2))); }
      }
      return true;
    }
    if (ax === 'tone') {
      const c = Number.isFinite(L.cutoff) ? L.cutoff : 100, eh = (L.eq && Number.isFinite(L.eq.high)) ? L.eq.high : 0;
      if (d < 0) { if (c > 35) applyField(L, 'cutoff', clampN(c - 12, 35, 100)); applyField(L, 'eq.high', clampN(eh - 2, -12, 6)); }
      else { if (c < 100) applyField(L, 'cutoff', clampN(c + 12, 35, 100)); else applyField(L, 'eq.high', clampN(eh + 2, -12, 6)); }
      return true;
    }
    if (ax === 'dyn') { const v = clampN(dynOf(L) + 15 * d, 0, 100); cur.meta.dyn = Object.assign({}, cur.meta.dyn, { [L.id]: v }); bothCopies(L, (x) => writeDyn(x, v)); return true; }
    if (ax === 'space') { applyField(L, 'revSend', clampN((+L.revSend || 0) + 6 * d, 0, 60)); return true; }
    if (ax === 'width') {
      const v = +L.space || 0;
      if (L.panMode === 'pan') { if (!v) return false; applyField(L, 'space', clampN(Math.round(v * (d > 0 ? 1.35 : 0.65)), -90, 90)); }
      else applyField(L, 'space', clampN(v + 15 * d, 0, 100));
      return true;
    }
    if (ax === 'reg') { const r = regOf(L) + d; if (r < 1 || r > 8) return false; bothCopies(L, (x) => { x.instrument = Object.assign({}, x.instrument, { register: r }); }); return true; }
    if (ax === 'vary') {
      if (repOk(L)) { const v = clampN(repOf(L) + 25 * d, 0, 100); cur.meta.rep = Object.assign({}, cur.meta.rep, { [L.id]: v }); bothCopies(L, (x) => writeRep(x, v, cur.cfg)); }
      const order = ['hold', 'ev', 'rest'], at = Math.max(0, order.indexOf(chgOf(L) || 'ev')), to = order[clampN(at + d, 0, 2)];
      bothCopies(L, (x) => writeChg(x, to));
      return true;
    }
    return false;
  }
  function steer(ax, d, only) {
    if (!cur || !cur.cfg || cur.comp) return;
    const before = { cfg: clone(cur.cfg), meta: clone(cur.meta) };
    const lab = (STEER.find((x) => x[0] === ax) || [])[d > 0 ? 2 : 1];
    let moved = [];
    if (ax === 'tempo') { const v = clampN((+cur.meta.bpm || 120) + 6 * d, 40, 200); applyTempo(v); moved = [v + ' bpm']; }
    else (only ? [only] : (cur.cfg.layers || [])).forEach((L) => { try { if (steerLayer(L, ax, d)) moved.push(L.name); } catch (e) { console.warn('[lessen] steer', e); } });
    if (!moved.length) { toast(lab + ': nothing more to move that way'); return; }
    keepSaved(); paint();
    toast(lab + ' — ' + moved.join(', '), 'Undo', () => {
      if (!cur) return;
      cur.cfg = before.cfg; cur.meta = before.meta; ensureVibPatches(cur.cfg); keepSaved();
      if (playing) restartIfPlaying(); else paint();
    });
  }
  function paintSteer() {
    const L = selLayer();
    const pair = (ax, a, b, ok) => '<div class="sp"><button type="button" data-ax="' + ax + '" data-d="-1"' + (ok ? '' : ' disabled') + '>− ' + a + '</button>' +
      '<button type="button" data-ax="' + ax + '" data-d="1"' + (ok ? '' : ' disabled') + '>' + b + ' +</button></div>';
    $('ls-steer-all').innerHTML = STEER.map(([ax, a, b]) => pair(ax, a, b, true)).join('');
    $('ls-steer-lay').innerHTML = L ? STEER.filter(([ax]) => ax !== 'tempo').map(([ax, a, b]) => pair(ax, a, b, steerOk(L, ax))).join('') : '';
  }
  // ── CHORDS ▸ THE COMP — struck on a hit pattern, held for `Sustain` ─────────────
  // A Chords layer is a one-bar part (`bars: 1`, so the pattern is a bar and repeats)
  // with a DRAWN hit row (`rhythm.cells`, 16 sixteenths — Bloom stretches a drawn row
  // over the whole cycle, so the part being a bar is what keeps it a bar), a chord on
  // every hit (`pitch.kind: 'chord'`, following the changes as each hit lands), held
  // for `shape.lenRatio` of the gap to the next hit: 100 = rings until the next one,
  // low = a stab. Pinned against Flux's rotation like the bass (`vary: 1`).
  const COMP_HITS = {
    whole: { lab: 'One a bar', cells: [0], len: 100 }, halves: { lab: 'Two a bar', cells: [0, 8], len: 95 },
    quarters: { lab: 'Every beat', cells: [0, 4, 8, 12], len: 80 }, charleston: { lab: 'Charleston', cells: [0, 6], len: 70 },
    push: { lab: 'Push', cells: [0, 10], len: 90 }, skank: { lab: 'Off-beats', cells: [2, 6, 10, 14], len: 25 },
    anticip: { lab: 'Anticipate', cells: [0, 14], len: 95 },
  };
  function writeChordComp(L, id) {
    const H = COMP_HITS[id] || COMP_HITS.whole, p = L.part; if (!p) return;
    const cells = new Array(16).fill(0); H.cells.forEach((i) => { cells[i] = 1; });
    p.kind = 'live'; p.bars = 1; p.barsMode = 'fill';
    p.rhythm = { kind: 'drawn', steps: 16, cells, vary: 1 };
    p.pitch = { kind: 'chord', voices: Math.max(3, ((p.pitch && p.pitch.voices) | 0) || 3), degree: 1 };
    p.shape = Object.assign({}, p.shape, { lenRatio: H.len, holdSteps: 0 });
    delete L.ring; delete L.partFor; delete L.restProb;
  }
  function isComp(L) { return !!(L && L.part && L.part.rhythm && L.part.rhythm.kind === 'drawn' && Array.isArray(L.part.rhythm.cells) && L.part.pitch && L.part.pitch.kind === 'chord' && !isKit(L)); }
  function paintHits(L) {
    const chordsRole = !!L && !isKit(L) && roleName(L) === 'chords';
    $('ls-hits-row').hidden = !chordsRole; if (!chordsRole) return;
    const comp = isComp(L);
    $('ls-hits-grid').hidden = !comp;
    $('ls-hits-grid').style.setProperty('--lc', layerColor(L));
    if (comp) {
      const cells = L.part.rhythm.cells;
      $('ls-hits-grid').innerHTML = [...Array(16).keys()].map((i) => '<button type="button" class="bc' + (cells[i] ? ' on' : '') + (i % 4 === 0 ? ' q' : '') + '" data-hit="' + i + '" aria-pressed="' + !!cells[i] + '" aria-label="Step ' + (i + 1) + '"></button>').join('');
      $('ls-hits-hint').textContent = 'where in the bar the chord is struck — tap a step (' + cells.filter(Boolean).length + ' a bar)';
      $('ls-hits-acts').innerHTML = Object.keys(COMP_HITS).map((k) => '<button type="button" class="btn" data-comp="' + k + '">' + COMP_HITS[k].lab + '</button>').join('');
    } else {
      $('ls-hits-hint').textContent = 'this layer plays a moving pattern — make it held chords to set where they are struck';
      $('ls-hits-acts').innerHTML = '<button type="button" class="btn" data-comp="whole">Play as held chords</button>';
    }
  }
  // ── TIGHT RHYTHM (2026-12-27, "rhythm across layers needs to be tightened up") ──
  // Bloom's makers size a melodic grid for the CYCLE and the part then tiles it per
  // BAR, so a line could land 19 or 30 steps to the bar — onsets between the
  // sixteenths, drifting against the drums. Every generated layer is snapped to a
  // grid the bar divides (quarters, eighths, triplets, sixteenths) and loses the
  // random timing nudges (humanize, start / rate scatter).
  function tightenLayer(L) {
    delete L.humanize; delete L.startVary;
    const r = L.part && L.part.rhythm; if (!r) return;
    delete r.rateVar; delete r.offset;
    if (isKit(L) || r.kind !== 'euclid' || isDrone(L)) return;
    const g = gridOf(L); if (!g || [4, 8, 12, 16].includes(g)) return;
    writeGrid(L, g < 6 ? 4 : g < 10 ? 8 : g < 14 ? 12 : 16);
  }
  // ── SOUND ▸ ENVELOPE — the layer's attack, decay, sustain, release ─────────────────
  // `instrument.attack/decay/sustain/release` (ms, ms, %, ms) — the engine's own fields,
  // read per note, so an edit is heard from the next note. Not on a ◐ Loop (its pieces
  // carry their own envelope). The time sliders run on a curve: the short end, where an
  // ear hears every few milliseconds, gets most of the travel.
  const ENV_MAX = { attack: 8000, decay: 4000, release: 12000 };
  const ENV_DEF = { attack: 400, decay: 200, sustain: 80, release: 1200 };   // the engine's normalizer defaults
  const ENV_SHAPES = [['pluck', 'Pluck', { attack: 3, decay: 260, sustain: 0, release: 300 }, 'a plucked string — sharp, gone quickly'],
    ['piano', 'Piano', { attack: 4, decay: 1400, sustain: 25, release: 700 }, 'struck — a bright start that fades while held'],
    ['soft', 'Soft', { attack: 120, decay: 500, sustain: 75, release: 1400 }, 'eases in, rings out gently'],
    ['pad', 'Pad', { attack: 1500, decay: 900, sustain: 90, release: 4000 }, 'swells in slowly and lingers'],
    ['organ', 'Organ', { attack: 8, decay: 80, sustain: 100, release: 120 }, 'on while held, off when let go']];
  const envMs = (k, p) => Math.round(ENV_MAX[k] * Math.pow(p / 100, 3));
  const envPos = (k, ms) => Math.round(100 * Math.cbrt(Math.max(0, Math.min(1, ms / ENV_MAX[k]))));
  function envOf(L) { const i = L.instrument || {}; const o = {}; Object.keys(ENV_DEF).forEach((k) => { o[k] = Number.isFinite(+i[k]) && i[k] !== '' && i[k] != null ? +i[k] : ENV_DEF[k]; }); return o; }
  const envOk = (L) => !!(L && L.instrument && L.instrument.voice !== 'loop');
  const msLabel = (ms) => ms >= 1000 ? (Math.round(ms / 100) / 10) + ' s' : ms + ' ms';
  function envShapeOf(L) { const e = envOf(L); const near = (a, b) => Math.abs(a - b) <= Math.max(3, b * 0.08); const s = ENV_SHAPES.find(([, , v]) => Object.keys(v).every((k) => near(e[k], v[k]))); return s ? s[0] : ''; }
  function paintEnv(L) {
    const ok = envOk(L);
    ['ls-env-row', 'ls-env-a-row', 'ls-env-d-row', 'ls-env-s-row', 'ls-env-r-row'].forEach((id) => { $(id).hidden = !ok; });
    if (!ok) return;
    const e = envOf(L), sh = envShapeOf(L);
    $('ls-env').innerHTML = segHtml(ENV_SHAPES.map(([id, lab]) => [id, lab]), sh, 'env');
    $('ls-env-hint').textContent = sh ? ENV_SHAPES.find((x) => x[0] === sh)[3] : 'your own shape — pick one above to start from it';
    $('ls-env-a').value = envPos('attack', e.attack); $('ls-env-a-val').textContent = msLabel(e.attack);
    $('ls-env-d').value = envPos('decay', e.decay); $('ls-env-d-val').textContent = msLabel(e.decay);
    $('ls-env-s').value = e.sustain; $('ls-env-s-val').textContent = e.sustain + '%';
    $('ls-env-r').value = envPos('release', e.release); $('ls-env-r-val').textContent = msLabel(e.release);
  }
  function envVal(k, p) { return k === 'sustain' ? p : envMs(k, p); }
  // ── SOUND ▸ MOVEMENT — the layer's LFOs: tremolo (VCA), vibrato (VCO), filter wobble (VCF)
  // `L.mod` {sync: 'free'|'sync', vca|vco|vcf: {depth, rate, shape}} — Bloom's own per-layer
  // matrix. Depth 0 = off (the engine disposes the source); Speed 0–100 is ~50 s → 8 Hz
  // free, or 2 bars → a sixteenth in tempo. Pushed live through `_ambSyncTarget`, the
  // engine's per-target sync (it builds the source when depth leaves 0).
  const MOD_T = [['vca', 'Tremolo'], ['vco', 'Vibrato'], ['vcf', 'Filter wobble']];
  const MOD_SHAPES = [['sine', 'Smooth'], ['triangle', 'Even'], ['square', 'Choppy'], ['smooth', 'Drift']];
  const MOD_DEF = { vca: { depth: 0, rate: 30, shape: 'sine' }, vco: { depth: 0, rate: 20, shape: 'sine' }, vcf: { depth: 0, rate: 15, shape: 'sine' } };
  const MOD_START = { vca: 85, vco: 90, vcf: 45 };   // ~3 Hz tremolo, ~5 Hz vibrato, a sweep every ~2 s
  function lfoOf(L, t) { return Object.assign({}, MOD_DEF[t], L.mod && L.mod[t]); }
  function modRateLabel(L, r) {
    if (L.mod && L.mod.sync === 'sync') {
      const beats = [8, 4, 2, 1, 0.5, 0.25][Math.min(5, Math.round(r / 100 * 5))];
      return beats === 8 ? 'every 2 bars' : beats === 4 ? 'every bar' : beats === 2 ? 'every 2 beats' : beats === 1 ? 'every beat' : beats === 0.5 ? 'each 8th' : 'each 16th';
    }
    const hz = 0.02 * Math.pow(400, r / 100);
    return hz < 1 ? 'every ' + (Math.round(10 / hz) / 10) + ' s' : (Math.round(hz * 10) / 10) + ' Hz';
  }
  function paintMod(L) {
    const ok = !!(L && L.instrument && L.instrument.voice !== 'loop');
    let any = false;
    MOD_T.forEach(([t]) => {
      $('ls-mod-' + t + '-row').hidden = !ok;
      if (!ok) { $('ls-mod-' + t + '-rate-row').hidden = true; $('ls-mod-' + t + '-sh-row').hidden = true; return; }
      const m = lfoOf(L, t), on = (m.depth | 0) > 0; any = any || on;
      $('ls-mod-' + t).value = m.depth | 0; $('ls-mod-' + t + '-row').querySelector('.val').textContent = on ? String(m.depth | 0) : 'Off';
      $('ls-mod-' + t + '-rate-row').hidden = !on; $('ls-mod-' + t + '-sh-row').hidden = !on;
      $('ls-mod-' + t + '-rate').value = m.rate | 0; $('ls-mod-' + t + '-rate-row').querySelector('.val').textContent = modRateLabel(L, m.rate | 0);
      $('ls-mod-' + t + '-sh-row').querySelector('.mod-sh').innerHTML = segHtml(MOD_SHAPES, MOD_SHAPES.some(([v]) => v === m.shape) ? m.shape : '', 'msh');
    });
    $('ls-mod-sync-row').hidden = !any;
    const sync = L && L.mod && L.mod.sync === 'sync';
    $('ls-mod-sync').innerHTML = segHtml([['free', 'Free'], ['sync', 'In tempo']], sync ? 'sync' : 'free', 'msy');
    $('ls-mod-sync-hint').textContent = sync ? 'the wobbles lock to the beat' : 'the wobbles run at their own speed';
  }
  function modEdit(fn) {
    hearSoon('now');
    fluxEdit((x) => {
      if (!x.mod || typeof x.mod !== 'object') x.mod = { sync: 'free' };
      fn(x.mod);
      if (playing && x !== selLayer()) {   // the engine's copy: rebuild/update each wobble now
        try { _E = E; const k = gateKey(x.id), e = E.mod && E.mod[k]; if (e) MOD_T.forEach(([t]) => { _ambSyncTarget(e, k, t, { [k]: x }); }); } catch (er) { console.warn('[lessen] mod', er); }
      }
    });
  }
  // ── PHRASING — space and bursts, so a line is not one even stream (user, 2026-12-27:
  // "too regular … bursts of notes and more space between notes, more variety in
  // density"). Bloom's own windowed stage (`breathStage`): ⏸ Breath holds a beat / bar
  // / change back (`breath` {amount, len, where, pair}), ✦ Flourish subdivides a
  // window so the rate jumps (`flourish` {amount, wild, where}), and gesture cells
  // (`phrasing`) shape an onset into a figure that lands on a long note. All seeded per
  // take and per pass, so density moves from bar to bar.
  const PH_ROLES = ['melody', 'line', 'lead', 'arp', 'piano', 'pulse', 'bass'];
  function phraseOk(L) { return !!(L && L.part && !isKit(L) && !isDrone(L) && !isComp(L)); }
  function phraseLayer(L, mode) {
    const k = roleName(L); if (!phraseOk(L) || !PH_ROLES.includes(k)) return;
    const lead = k === 'melody' || k === 'line' || k === 'lead';
    const amb = mode === 'ambient';
    // BEAT windows mostly: a burst is a beat-long run, and neighbouring beats resting
    // together make gaps of every length (a BAR window turned a whole bar into 30 notes)
    // a burst shares its window with a rest, so with bursts the windows are always BEATS;
    // a line with no bursts may breathe in whole bars instead
    const bu = k === 'bass' ? 0 : amb ? 5 * irand(0, 3) : lead || k === 'piano' ? 5 * irand(4, 7) : 5 * irand(1, 4);
    const len = bu > 0 || k === 'piano' || k === 'bass' ? 'beat' : pick(['beat', 'bar']);
    const sp = k === 'bass' ? irand(0, 3) * 5 : k === 'piano' ? 5 * irand(3, 6) : lead ? 5 * irand(6, 10) : 5 * irand(2, 6);
    if (sp > 0) L.breath = { amount: sp, len, where: pick(['', 'end', 'end']), pair: lead ? pick(['', 'fill', 'enter']) : '' };
    // the size follows how fast the line already moves: a sixteenth line only doubles
    const g = gridOf(L) || 8;
    if (bu > 0) { if (!L.breath) L.breath = { amount: 0, len: 'beat', where: '', pair: '' }; L.flourish = { amount: bu, wild: g >= 16 ? 0 : g >= 12 ? 5 * irand(0, 4) : 5 * irand(4, 10), where: pick(['', 'end', 'chg']), walk: 1 }; }   // walk: a run, not one key hammered
    if (lead || k === 'piano') L.phrasing = 5 * irand(3, 7);
  }
  function paintPhrase(L) {
    const ok = phraseOk(L);
    ['ls-ph-space-row', 'ls-ph-slen-row', 'ls-ph-burst-row', 'ls-ph-bsize-row', 'ls-ph-gest-row'].forEach((id) => { $(id).hidden = !ok; });
    if (!ok) return;
    const b = L.breath || {}, f = L.flourish || {};
    $('ls-ph-space').value = b.amount | 0; $('ls-ph-space-val').textContent = (b.amount | 0) ? String(b.amount | 0) : 'Off';
    $('ls-ph-slen').innerHTML = segHtml([['beat', 'A beat'], ['bar', 'A bar'], ['chg', 'A chord']], b.len || 'bar', 'phl', !(b.amount > 0));
    $('ls-ph-burst').value = f.amount | 0; $('ls-ph-burst-val').textContent = (f.amount | 0) ? String(f.amount | 0) : 'Off';
    const w = Number.isFinite(f.wild) ? f.wild : 50;
    $('ls-ph-bsize').value = w; $('ls-ph-bsize-val').textContent = String(w); $('ls-ph-bsize').disabled = !(f.amount > 0);
    $('ls-ph-gest').value = L.phrasing | 0; $('ls-ph-gest-val').textContent = (L.phrasing | 0) ? String(L.phrasing | 0) : 'Off';
  }
  // SWING (Jazz): the layer's off-beat eighths land late by `amt`
  function swingLayer(L, amt) {
    L.swing = amt;
    if (L.part) L.part.timing = Object.assign({}, L.part.timing, { swingDiv: 8 });
  }
  // ── NOTES & RHYTHM ▸ VOICINGS + STRUM — for any layer that plays chords ──────────
  //   Voicings   0–100 → `pitch.voices` 3…7 and `pitch.spread` 0…2 (wider across octaves)
  //   Variation  0–100 → how far each voicing moves from the base chord: Bloom's voicer
  //              (`chordMode`, at least 'chords' — inversions; Salt's Chords+ / Monk add
  //              extensions) with `variety`, `roam` (now and then the chord built on a
  //              neighbouring tone) and `feel: 'stochastic'` (re-picked every occurrence).
  //              `meta.vvar` {id: 0–100} — Salt's Amount no longer overrides a layer's own.
  //   Strum      0–100 → `L.strum`: the share of the gap to the next hit the chord's notes
  //              spread over (low = a strum, 100 = an arpeggio); direction `strumDown`,
  //              Mixed = `strumFidelity` (the order wanders)
  function voiceOk(L) { return !!(L && L.part && L.part.pitch && (L.part.pitch.kind === 'chord' || L.part.pitch.kind === 'mixed') && !isKit(L)); }
  function vcOf(L) { const t = L.part.pitch; return Math.max(0, Math.min(100, Math.round((((t.voices | 0) || 3) - 3) * 25))); }
  function writeVc(L, v) { const t = L.part.pitch; t.voices = 3 + Math.round(v / 25); t.spread = Math.round(v / 50); }
  function vvarOf(L) { const m = cur && cur.meta && cur.meta.vvar; return m && Number.isFinite(m[L.id]) ? m[L.id] : 0; }
  function writeVvar(L, v) {
    const t = L.part.pitch, sm = cur && cur.meta.salt && cur.meta.salt.mode;
    if (v > 0) { if (!t.chordMode) t.chordMode = 'chords'; t.variety = v; t.roam = Math.round(v * 0.45); t.feel = 'stochastic'; }
    else { delete t.roam; delete t.feel; if (!sm) { delete t.chordMode; delete t.variety; } else t.variety = (cur.meta.salt.amount | 0); }
  }
  // HANDS (a layer playing chords AND a line — the piano): where the line sits.
  // `pitch.lineUp`: absent/1 = an octave over the chords (a melody), -1 = an octave
  // under (a bass line — the engine's third value, 2026-12-27), 0 = the same range.
  const HANDS = [['over', 'Melody over chords', 'the right hand leads; the chords sit underneath'],
    ['under', 'Bass under chords', 'a single-note bass line; the chords sit above it'],
    ['same', 'Together', 'the line and the chords in the same range'],
    ['alt', 'Alternate', 'melody over, then a bass line under — switching on the bar line']];
  function handsOf(L) { const u = L.part.pitch.lineUp; return u < 0 ? 'under' : u === 0 ? 'same' : 'over'; }
  function writeHands(L, id) { const t = L.part.pitch; if (id === 'under') t.lineUp = -2; else if (id === 'same') t.lineUp = 0; else delete t.lineUp; }   // under: two octaves down — a real bass
  function strumDirOf(L) { return (L.strumFidelity | 0) > 0 ? 'mix' : L.strumDown ? 'down' : 'up'; }
  function writeStrum(L, v, dir) {
    if (v > 0) L.strum = v; else delete L.strum;
    if (dir === 'down') { L.strumDown = 1; delete L.strumFidelity; }
    else if (dir === 'mix') { delete L.strumDown; L.strumFidelity = 60; }
    else { delete L.strumDown; delete L.strumFidelity; }
  }
  function stLabel(v) { return !v ? 'Together' : v < 35 ? 'Strum' : v < 75 ? 'Rolled' : 'Arpeggio'; }
  function paintVoicing(L) {
    const ok = voiceOk(L);
    ['ls-vc-row', 'ls-vv-row', 'ls-st-row', 'ls-sd-row', 'ls-sl-row'].forEach((id) => { $(id).hidden = !ok; });
    const mixed = ok && L.part.pitch.kind === 'mixed';
    $('ls-hands-row').hidden = !mixed;
    if (!mixed) $('ls-hands-every-row').hidden = true;   // the Alternate row belongs to the piano — never left showing on another layer
    if (mixed) {
      const alt = metaMap('handsAlt')[L.id], h = alt != null ? 'alt' : handsOf(L);
      $('ls-hands-every-row').hidden = alt == null;
      if (alt != null) $('ls-hands-every').value = String(alt);
      $('ls-hands').innerHTML = HANDS.map(([id, lab]) => '<button type="button" class="' + (id === h ? 'sel' : '') + '" data-hands="' + id + '" role="radio" aria-checked="' + (id === h) + '">' + lab + '</button>').join('');
      $('ls-hands-hint').textContent = HANDS.find((x) => x[0] === h)[2];
    }
    if (!ok) return;
    const vc = vcOf(L), t = L.part.pitch;
    $('ls-vc').value = vc; $('ls-vc-val').textContent = String((t.voices | 0) || 3);
    $('ls-vc-hint').textContent = ((t.voices | 0) || 3) + ' notes to a chord' + ((t.spread | 0) > 0 ? ', spread over ' + (1 + (t.spread | 0)) + ' octaves' : ', close together');
    const vv = vvarOf(L); $('ls-vv').value = vv; $('ls-vv-val').textContent = vv ? String(vv) : 'Off';
    const st = (L.strum | 0); $('ls-st').value = st; $('ls-st-val').textContent = stLabel(st);
    $('ls-st-hint').textContent = 'all the notes at once ← → a strum ← → an arpeggio across the gap to the next chord';
    const sl = (L.strumLoose | 0); $('ls-sl').value = sl; $('ls-sl-val').textContent = sl ? String(sl) : 'Even'; $('ls-sl').disabled = !st;
    $('ls-sl-row').classList.toggle('off', !st);
    const d = strumDirOf(L);
    $('ls-sd').innerHTML = [['up', 'Up'], ['down', 'Down'], ['mix', 'Mixed']].map(([id, lab]) => '<button type="button" class="' + (id === d ? 'sel' : '') + '" data-sd="' + id + '"' + (st ? '' : ' disabled') + '>' + lab + '</button>').join('');
  }
  // ── NOTES & RHYTHM ▸ POLYRHYTHM ─────────────────────────────────────────────
  //   t3/t5/t6/t7 — N even hits across the bar (3 against 4…): a PULSE of N per bar
  //   m3/m5/m7e   — the layer's phrase loops every 3 or 5 beats, or 7 eighths,
  //                 against the 4/4 bar (a polymeter): the part gets that length and
  //                 stretches its pattern over it, sixteenths kept
  // `meta.poly` {id: {id, orig}} — `orig` is what it played before, so Off restores it.
  const POLY = [['', 'Off — with the bar'], ['t3', '3 against 4'], ['t5', '5 against 4'], ['t6', '6 against 4'], ['t7', '7 against 4'],
    ['m3', 'a 3-beat loop over 4'], ['m5', 'a 5-beat loop over 4'], ['m7e', 'a 7-eighth loop over 4']];
  const POLY_HINT = { t3: 'three even hits across each bar while the rest plays four', t5: 'five even hits across each bar', t6: 'six even hits a bar — triplet quarters',
    t7: 'seven even hits a bar', m3: 'its phrase comes round every 3 beats, so it lines up with the bar only every 3 bars',
    m5: 'its phrase comes round every 5 beats — back in line every 5 bars', m7e: 'its phrase comes round every 7 eighths — back in line every 7 bars' };
  function polyOk(L) { return !!(L && L.part && L.part.kind === 'live' && L.part.rhythm && (L.part.rhythm.kind === 'euclid' || L.part.rhythm.kind === 'pulse') && !isKit(L) && !isDrone(L)); }
  function polySnap(L) { return { rhythm: clone(L.part.rhythm), bars: L.part.bars, barsMode: L.part.barsMode }; }
  function writePoly(L, id) {
    const p = L.part;
    if (id[0] === 't') { const n = +id.slice(1); p.rhythm = { kind: 'pulse', n, steps: n, vary: 1 }; p.barsMode = 'fill'; if (!(p.bars >= 1)) p.bars = 1; return; }
    const beats = id === 'm3' ? 3 : id === 'm5' ? 5 : 3.5;
    const st = Math.round(beats * 4), r = p.rhythm, share = r.kind === 'euclid' ? (r.pulses | 0) / Math.max(1, r.steps | 0) : 0.5;
    p.bars = beats / 4; delete p.barsMode;
    p.rhythm = { kind: 'euclid', steps: st, pulses: Math.max(1, Math.min(st, Math.round(share * st))), rotate: 0, vary: 1 };
  }
  function polyOf(L) { const m = cur && cur.meta && cur.meta.poly; return (m && m[L.id] && m[L.id].id) || ''; }
  function setPoly(L, id) {
    const m = cur.meta, was = (m.poly || {})[L.id];
    const orig = was ? was.orig : polySnap(L);
    fluxEdit((x) => {
      if (!id) { if (orig) { x.part.rhythm = clone(orig.rhythm); x.part.bars = orig.bars; if (orig.barsMode) x.part.barsMode = orig.barsMode; else delete x.part.barsMode; } }
      else { if (was) { x.part.rhythm = clone(orig.rhythm); x.part.bars = orig.bars; if (orig.barsMode) x.part.barsMode = orig.barsMode; } writePoly(x, id); }
    });
    m.poly = Object.assign({}, m.poly); if (id) m.poly[L.id] = { id, orig }; else delete m.poly[L.id];
    keepSaved(); paintEditor();
  }
  function paintPoly(L) {
    const ok = polyOk(L) || !!polyOf(L); $('ls-ed-poly-row').hidden = !ok; if (!ok) return;
    const v = polyOf(L);
    $('ls-ed-poly').innerHTML = POLY.map(([id, lab]) => '<option value="' + id + '"' + (id === v ? ' selected' : '') + '>' + lab + '</option>').join('');
    $('ls-ed-poly-hint').textContent = v ? POLY_HINT[v] : 'plays with the bar, like the rest of the band';
  }
  // ── NOTES & RHYTHM ▸ BEAT — a drum layer's pattern, one bar of sixteenths ──
  // A generated beat is RULES (a euclid per drum, `rhythm.beat.lanes` {p, r}); the
  // engine falls back to a DRAWN grid (`rhythm.lanes`, 8 rows × steps) when the
  // rules give nothing. The grid shows what the beat actually plays (asked of
  // `V2.notesFor`, no rests or ghosts); the first edit turns the rules into that
  // drawn grid — the rules emptied but kept, so a Fill (which writes rules) still
  // plays over it — and pins it against Flux's rotation (`vary: 1`, see the bass).
  // Lanes in v1's order: Kick, Snare, Hat, Clap, Open hat, Tom, Crash, Perc.
  function isDrawnKit(L) {
    const r = L && L.part && L.part.rhythm;
    return !!(r && r.kind === 'drawn' && Array.isArray(r.lanes) && !(r.beat && (r.beat.lanes || []).some((e) => e && (e.p | 0) > 0)));
  }
  function kitCells(L) {
    const r = L.part.rhythm, rows = KIT_LANES.map(() => new Array(16).fill(0));
    if (isDrawnKit(L)) { r.lanes.forEach((row, li) => { if (rows[li]) (row || []).forEach((v, i) => { if (i < 16 && v) rows[li][i] = 1; }); }); return rows; }
    let cfg; try { cfg = E.getCfg(); } catch (e) { return rows; }
    const bq = (() => { try { return _ambBarQ() || 4; } catch (e) { return 4; } })();
    const bar = bq * 60 / Math.max(20, +(cur && cur.meta.bpm) || +cfg.bpm || 120), bars = Math.max(1, +L.part.bars || 1);
    const t = clone(L); delete t.restProb; delete t.ghosts; delete t.humanize; delete t.swing;
    let ns = []; try { ns = _v2.notesFor(t, { E, cfg, key: 'v2:' + t.id, cycleStart: 0, cycleSec: bars * bar }) || []; } catch (e) { ns = []; }
    ns.forEach((n) => { if (!n || n.ghost || !Number.isFinite(n.lane) || n.at >= bar - 1e-3) return; const i = Math.round(n.at / bar * 16); if (rows[n.lane] && i < 16) rows[n.lane][i] = 1; });
    return rows;
  }
  // ONE HAND ON THE HATS: an open hat and a closed hat on the same step are two hat
  // samples at once — heard as a flam. The open hat takes the step (2026-12-27).
  function chokeHats(rows) { if (rows[2] && rows[4]) rows[4].forEach((v, i) => { if (v) rows[2][i] = 0; }); return rows; }
  function writeKitCells(L, rows) {
    chokeHats(rows);
    // THE GRID IS ONE BAR: a drawn row spans the whole part, so on a 2-bar part each
    // step was an eighth and steps 9–16 played in the SECOND bar — "I turn a step on and
    // nothing plays" (2026-12-27). Written rows make the part exactly one bar.
    L.part.bars = 1; delete L.partFor;
    const r = L.part.rhythm;
    L.part.rhythm = Object.assign({}, r, { kind: 'drawn', steps: 16, lanes: rows.map((x) => x.slice()), vary: 1,
      beat: Object.assign({}, r.beat, { lanes: KIT_LANES.map(() => ({})) }) });
    delete L.part.rhythm.cells;
  }
  function paintBeatGrid(L) {
    const ok = !!L && isKit(L) && !!(L.part && L.part.rhythm);
    $('ls-beat-row').hidden = !ok; if (!ok) return;
    paintLaneEd(L); paintLaneFx(L); paintGhosts(L);
    const rows = kitCells(L);
    $('ls-beat-grid').style.setProperty('--lc', layerColor(L));
    $('ls-beat-grid').innerHTML = rows.map((row, li) => '<button type="button" class="bl' + (li === laneSel ? ' sel' : '') + '" data-lsel="' + li + '" title="Pick the ' + KIT_LANES[li] + ' — its sound and pattern below">' + KIT_LANES[li] + '</button>' +
      row.map((v, i) => '<button type="button" class="bc' + (v ? ' on' : '') + (i % 4 === 0 ? ' q' : '') + '" data-ln="' + li + '" data-st="' + i + '" aria-pressed="' + !!v + '" aria-label="' + KIT_LANES[li] + ' step ' + (i + 1) + '"></button>').join('')).join('');
  }
  // ── ONE DRUM AT A TIME (user, 2026-12-27: "re-generate a drum's sequence, or choose a
  // new sound per voice"). Tap a lane's name: its Sound (`instrument.laneKits[lane]` —
  // another kit's drum, or 'synth' = this layer's generated voice for it; absent = the
  // layer's own kit), 🎲 New sound (a fresh synth recipe for that one voice —
  // `synthKit.voices[lane]` — or another kit's drum), 🎲 New pattern, Clear.
  const LANE_PATS = [
    [[0, 8], [0, 6, 8], [0, 4, 8, 12], [0, 3, 8, 10], [0, 7, 10], [0, 10], [0, 3, 6, 10, 12], [0, 8, 11]],             // kick
    [[4, 12], [4, 12, 14], [8], [4, 11, 12], [4, 7, 12], [4, 12, 15]],                                                 // snare
    [[0, 2, 4, 6, 8, 10, 12, 14], [0, 4, 8, 12], [2, 6, 10, 14], [...Array(16).keys()], [0, 2, 3, 4, 6, 8, 10, 11, 12, 14]],   // hat
    [[4, 12], [12], [4], [12, 14]],                                                                                    // clap
    [[14], [6, 14], [2, 6, 10, 14], [10]],                                                                             // open hat
    [[13, 14, 15], [10, 13], [12, 14], [14, 15]],                                                                      // tom
    [[0], [0, 8]],                                                                                                     // crash
    [[3, 11], [6, 14], [5, 13], [2, 7, 10, 15], [1, 5, 9, 13]],                                                        // perc
  ];
  function laneKitOf(L, li) { const k = L.instrument.laneKits; return (Array.isArray(k) && k[li]) || L.instrument.kit || 'synth'; }
  function writeLaneKit(L, li, kit) {
    const k = Array.isArray(L.instrument.laneKits) ? L.instrument.laneKits.slice() : new Array(8).fill(null);
    while (k.length < 8) k.push(null);
    k[li] = kit && kit !== L.instrument.kit ? kit : null;
    if (k.some(Boolean)) L.instrument.laneKits = k; else delete L.instrument.laneKits;
  }
  function kitName(id) { return (kitList().find((x) => x[0] === id) || [, id])[1]; }
  // 🥁 THE DRUM'S OWN SETTINGS — `rhythm.laneFx[lane]`, Bloom's per-lane store:
  // v level %, p pan, t tune (st), c plays % of the time, m / s mute / solo, and for a
  // SAMPLE drum a / d / su / rl (attack, decay, sustain, release — absent = the kit's).
  // A SYNTH drum is a one-shot recipe, so its envelope is the recipe's own Decay
  // (`synthKit.voices[lane].decay`).
  const LANE_ROWS = [
    ['v', 'Level', 0, 200, 100, (x) => x + '%'], ['p', 'Pan', -100, 100, 0, (x) => (!x ? 'centre' : (x < 0 ? 'L' : 'R') + Math.abs(x))],
    ['t', 'Tune', -12, 12, 0, (x) => (x > 0 ? '+' : '') + x + ' st'], ['c', 'Plays', 0, 100, 100, (x) => x + '% of hits'],
  ];
  const LANE_ENV = [['a', 'Attack', 0, 2000, 1], ['d', 'Decay', 5, 4000, 300], ['su', 'Sustain', 0, 100, 0], ['rl', 'Release', 5, 4000, 150]];
  function laneFxOf(L, li) { const m = L.part && L.part.rhythm && L.part.rhythm.laneFx; return (m && m[String(li)]) || {}; }
  function writeLaneFx(L, li, patch) {
    const r = L.part.rhythm, map = Object.assign({}, r.laneFx), e = Object.assign({}, map[String(li)], patch);
    Object.keys(e).forEach((k) => { if (e[k] === null || e[k] === undefined) delete e[k]; });
    if (e.v === 100) delete e.v; if (e.p === 0) delete e.p; if (e.t === 0) delete e.t; if (e.c === 100) delete e.c; if (!e.m) delete e.m; if (!e.s) delete e.s;
    if (Object.keys(e).length) map[String(li)] = e; else delete map[String(li)];
    if (Object.keys(map).length) r.laneFx = map; else delete r.laneFx;
  }
  function synthVoice(L, li) {
    if (typeof _ambGenSynthKit !== 'function') return null;
    if (!L.synthKit || !Array.isArray(L.synthKit.voices) || L.synthKit.voices.length !== 8) L.synthKit = _ambGenSynthKit((L.synthKit && L.synthKit.seed) | 0 || (((L.id | 0) * 40503 + 1)));
    return L.synthKit.voices[li] || null;
  }
  function paintLaneFx(L) {
    const li = laneSel, f = laneFxOf(L, li), synth = laneKitOf(L, li) === 'synth';
    const row = (k, lab, lo, hi, v, face, cls) => '<div class="ctl"><label>' + esc(lab) + '</label><input type="range" class="' + cls + '" data-lf="' + k + '" min="' + lo + '" max="' + hi + '" step="1" value="' + v + '" aria-label="' + esc(KIT_LANES[li] + ' ' + lab) + '"><span class="val">' + esc(face) + '</span></div>';
    let h = LANE_ROWS.map(([k, lab, lo, hi, d, fmt]) => { const v = Number.isFinite(+f[k]) && f[k] !== undefined ? +f[k] : d; return row(k, lab, lo, hi, v, fmt(v), 'lf-sl'); }).join('');
    if (synth) {
      const vo = synthVoice(clone(L), li), dv = vo ? (vo.decay | 0) : 200;
      h += row('sd', 'Decay', 15, 3000, dv, msLabel(dv), 'lf-sd');
    } else {
      h += LANE_ENV.map(([k, lab, lo, hi, d]) => { const set = Number.isFinite(+f[k]) && f[k] !== undefined; const v = set ? +f[k] : d; return row(k, lab, lo, hi, v, set ? (k === 'su' ? v + '%' : msLabel(v)) : 'the kit’s', 'lf-sl'); }).join('') +
        '<div class="ctl-hint">the envelope starts as the kit plays it — move a slider to shape this drum</div>';
    }
    $('ls-lane-fx').innerHTML = h;
    $('ls-lane-mute').classList.toggle('on', !!f.m); $('ls-lane-mute').setAttribute('aria-pressed', String(!!f.m));
    $('ls-lane-solo').classList.toggle('on', !!f.s); $('ls-lane-solo').setAttribute('aria-pressed', String(!!f.s));
  }
  function lfFace(k, v) { const r = LANE_ROWS.find((x) => x[0] === k); if (r) return r[5](v); return k === 'su' ? v + '%' : msLabel(v); }
  function paintGhosts(L) {
    const v = Math.round(+L.ghosts || 0);
    $('ls-beat-gh').value = v; $('ls-beat-gh-val').textContent = v ? v + '%' : 'Off';
  }
  function paintLaneEd(L) {
    const ok = !!L && isKit(L); $('ls-lane-ed').hidden = !ok; if (!ok) return;
    $('ls-lane-ed').style.setProperty('--lc', layerColor(L));
    const li = laneSel, k = laneKitOf(L, li);
    $('ls-lane-name').textContent = KIT_LANES[li];
    $('ls-lane-kit').innerHTML = kitList().map(([id, lab]) => '<option value="' + esc(id) + '"' + (id === k ? ' selected' : '') + '>' + esc(id === 'synth' ? 'Synth — generated' : lab) + (id === L.instrument.kit ? ' (the kit)' : '') + '</option>').join('');
    $('ls-lane-hint').textContent = k === 'synth' ? 'a generated synth ' + KIT_LANES[li].toLowerCase() + ' — 🎲 New sound makes another'
      : KIT_LANES[li] + ' from ' + kitName(k) + (k === L.instrument.kit ? '' : ' — the rest of the kit stays ' + kitName(L.instrument.kit)) + ' — 🎲 New sound tries another kit';
  }
  function laneNewPattern(L, li) {
    const rows = kitCells(L), now = rows[li].map((v, i) => (v ? i : -1)).filter((i) => i >= 0).join(',');
    const pool = LANE_PATS[li] || [[0]], fresh = pool.filter((p) => p.join(',') !== now);
    const pat = pick(fresh.length ? fresh : pool);
    rows[li] = new Array(16).fill(0); pat.forEach((i) => { rows[li][i] = 1; });
    fluxEdit((x) => writeKitCells(x, rows));
  }
  function laneNewSound(L, li) {
    const k = laneKitOf(L, li);
    if (k === 'synth') {
      if (typeof _ambGenSynthKit !== 'function') { toast('No synth voices here'); return; }
      const v = _ambGenSynthKit(Math.floor(Math.random() * 1e9)).voices[li];
      fluxEdit((x) => {
        if (!x.synthKit || !Array.isArray(x.synthKit.voices) || x.synthKit.voices.length !== 8) x.synthKit = _ambGenSynthKit((x.synthKit && x.synthKit.seed) | 0 || (((x.id | 0) * 40503 + 1)));
        x.synthKit = Object.assign({}, x.synthKit, { voices: x.synthKit.voices.map((o, i) => (i === li ? clone(v) : o)) });
      });
      try { if (typeof _ambSyncSynthKit === 'function') _ambSyncSynthKit(E); } catch (e) {}
      return;
    }
    const kits = kitList().map((x) => x[0]).filter((id) => id !== 'synth' && id !== k);
    if (!kits.length) { toast('No other kits to try'); return; }
    setLaneKit(L, li, pick(kits));
  }
  function setLaneKit(L, li, kit) {
    if (kit && kit !== 'synth') { try { ensureSampleLoaded(kit); } catch (e) {} }
    fluxEdit((x) => writeLaneKit(x, li, kit));
  }
  function newBeatRows() {
    const rows = KIT_LANES.map(() => new Array(16).fill(0));
    const put = (li, idxs) => idxs.forEach((i) => { rows[li][i] = 1; });
    put(0, pick([[0, 8], [0, 6, 8], [0, 4, 8, 12], [0, 3, 8, 10], [0, 7, 10]]));   // kick
    put(1, pick([[4, 12], [4, 12, 14], [8], [4, 11, 12]]));                         // snare
    const hat = pick([[0, 2, 4, 6, 8, 10, 12, 14], [0, 4, 8, 12], [2, 6, 10, 14], [...Array(16).keys()]]);
    put(2, hat);
    if (Math.random() < 0.3) put(4, [14]);                                            // an open hat at the end
    if (Math.random() < 0.3) put(7, pick([[3, 11], [6, 14], [5, 13]]));               // a little percussion
    return rows;
  }
  // ── NOTES & RHYTHM ▸ SHAPE — the grid a line plays on, how full it is, and where
  // its notes fall in the bar. Written through the engine's own speed writer
  // (`V2.setSpeed`: the count / the grid, per bar when the part tiles), so it can
  // never disagree with what Bloops' Speed control would write. A drone (Motion
  // decides its strikes) and a drum kit (its lanes) have their own shape.
  const GRIDS = [[4, '1/4', 'quarter notes — one a beat'], [8, '1/8', 'eighth notes'], [12, 'Trip', 'eighth-note triplets — three to a beat'], [16, '1/16', 'sixteenth notes']];
  // ── SOUND ▸ STEREO — its one home (it left Effects ▸ Mix) ─────────────────
  function posLabel(v) { return !v ? 'centre' : (v < 0 ? 'L' : 'R') + Math.abs(v); }
  function stereoLabel(L) { return L.panMode === 'pan' ? posLabel(+L.space || 0) : ((+L.space || 0) > 0 ? 'spread ' + (+L.space | 0) + '%' : 'mono'); }
  function paintStereo(L) {
    const m = L.panMode === 'pan' ? 'pan' : 'spread', v = +L.space || 0;
    $('ls-ed-st').innerHTML = [['pan', 'Pan'], ['spread', 'Spread']].map(([id, lab]) => '<button type="button" class="' + (id === m ? 'sel' : '') + '" data-st="' + id + '" role="radio" aria-checked="' + (id === m) + '">' + lab + '</button>').join('');
    $('ls-ed-st-hint').textContent = m === 'pan' ? 'the whole layer sits at one spot, left to right' : 'each note lands somewhere across the width — 0 is mono, in the middle';
    const pos = $('ls-ed-pos');
    pos.min = m === 'pan' ? -100 : 0;
    pos.value = m === 'pan' ? v : Math.max(0, v);
    $('ls-ed-pos-l').textContent = m === 'pan' ? 'Pan' : 'Width';
    $('ls-ed-pos-val').textContent = m === 'pan' ? posLabel(v) : Math.max(0, v | 0) + '%';
  }
  function shapeOk(L) {
    const r = L && L.part && L.part.rhythm;
    return !!r && !isDrone(L) && !isKit(L) && (r.kind === 'pulse' || r.kind === 'euclid');
  }
  function gridOf(L) { let v = null; try { v = _v2.speedOf(L); } catch (e) {} return Number.isFinite(v) ? Math.round(v) : null; }
  function gridLabel(L) { const g = gridOf(L), G = GRIDS.find((x) => x[0] === g); return G ? G[1] : (g ? g + '/bar' : '—'); }
  function busyOf(L) {
    const r = L.part.rhythm;
    return r.kind === 'euclid' ? Math.round(100 * (r.pulses | 0) / Math.max(1, r.steps | 0)) : 100;
  }
  // a pulse plays every step — make it a euclid so some can be left out
  function asEuclid(L) {
    const r = L.part.rhythm;
    if (r.kind === 'pulse') L.part.rhythm = { kind: 'euclid', steps: Math.max(2, r.n | 0 || 8), pulses: Math.max(1, r.n | 0 || 8), rotate: 0 };
    return L.part.rhythm;
  }
  function writeGrid(L, g) { const share = busyOf(L) / 100; try { _v2.setSpeed(E, L, g, share); } catch (e) {} }
  function writeBusy(L, pct) { const r = asEuclid(L); r.pulses = Math.max(1, Math.min(r.steps, Math.round(r.steps * pct / 100))); }
  function writePattern(L, how) {
    const r = asEuclid(L), st = Math.max(1, r.steps | 0);
    if (how === 'new') { let v = r.rotate | 0; for (let t = 0; t < 6 && v === (r.rotate | 0) && st > 1; t++) v = irand(0, st - 1); r.rotate = v; }
    else r.rotate = (((r.rotate | 0) - (+how)) % st + st) % st;   // ▶ moves the notes later
  }
  function paintShape(L) {
    const ok = shapeOk(L);
    ['ls-ed-grid-row', 'ls-ed-busy-row', 'ls-ed-pat-row'].forEach((id) => { $(id).hidden = !ok; });
    if (!ok) return;
    const g = gridOf(L), G = GRIDS.find((x) => x[0] === g);
    $('ls-ed-grid').innerHTML = GRIDS.map((x) => '<button type="button" class="' + (x[0] === g ? 'sel' : '') + '" data-grid="' + x[0] + '" role="radio" aria-checked="' + (x[0] === g) + '">' + x[1] + '</button>').join('');
    $('ls-ed-grid-hint').textContent = G ? G[2] : 'its own grid (' + (g || '?') + ' a bar) — pick one to change it';
    const b = busyOf(L);
    $('ls-ed-busy').value = b; $('ls-ed-busy-val').textContent = b + '%';
    const r = L.part.rhythm;
    $('ls-ed-pat-hint').textContent = r.kind === 'euclid' && (r.pulses | 0) < (r.steps | 0)
      ? 'where in the bar the notes fall — shifted ' + (r.rotate | 0) + ' of ' + (r.steps | 0) + ' steps'
      : 'every step plays — lower Busy to give the pattern gaps to move';
  }
  function rowHtml(L, r) {
    if (r.t === 'space') {   // one store, two meanings by Stereo mode (the card's rule)
      return (L.panMode === 'pan')
        ? rowHtml(L, sl('space', 'Pan', -100, 100, 0, '−100 left · 0 centre · +100 right'))
        : rowHtml(L, Object.assign(sl('space', 'Width', 0, 100, 0, 'how wide each note scatters · 0 = mono'), { clamp0: true }));
    }
    const hint = r.hint ? '<div class="ctl-hint">' + esc(r.hint) + '</div>' : '';
    if (r.t === 'sl') {
      let v = +valOf(L, r); if (r.clamp0) v = Math.max(0, v);
      return '<div class="ctl"><label>' + esc(r.lab) + '</label>' +
        '<input type="range" min="' + r.lo + '" max="' + r.hi + '" step="1" value="' + v + '" data-f="' + r.f + '" data-unit="' + esc(r.unit) + '" aria-label="' + esc(r.lab) + '">' +
        '<span class="val">' + v + esc(r.unit) + '</span>' + hint + '</div>';
    }
    if (r.t === 'sel') {
      const v = String(valOf(L, r));
      return '<div class="ctl"><label>' + esc(r.lab) + '</label><select class="sel" data-f="' + r.f + '" aria-label="' + esc(r.lab) + '">' +
        r.opts.map((o) => '<option value="' + esc(o[0]) + '"' + (o[0] === v ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>' + hint + '</div>';
    }
    const on = !!getPath(L, r.f);
    return '<div class="ctl"><label>' + esc(r.lab) + '</label><button type="button" class="btn tog' + (on ? ' on' : '') + '" data-f="' + r.f + '" aria-pressed="' + on + '">' +
      (on ? esc(r.onTxt) : 'Off') + '</button>' + hint + '</div>';
  }

  // Write one field onto the piece and the sounding copy, then make it heard.
  function applyField(L, f, v) {
    setPath(L, f, v);
    if (!playing) return;
    if (/^(level|eq\.|fx|pan|space|send|rev)/.test(f)) hearSoon('now');
    const key = gateKey(L.id);
    let live = null;
    try { live = (E.getCfg().layers || []).find((x) => String(x.id) === String(L.id)); } catch (e) {}
    if (!live) return;
    setPath(live, f, v);
    _E = E;   // the apply helpers read the engine through `_E`
    try {
      if (f === 'level') { const e = E.mod && E.mod[key]; if (e && e.levelGain) e.levelGain.gain.value = _ambLevelGain(v); }
      else if (f.indexOf('eq.') === 0) _ambApplyEq(key, live);
      else { _ambApplyLayerFx(key, live); _ambApplyLayerPan(key, live); }
      // an effect switched in or out changes the chain itself (the send is always there —
      // its gain is set above, and a sync would reopen every silenced layer's send)
      if (/\.(mix|on)$/.test(f)) _ambSyncModsSoon(E);
      if (!audible(L)) holdMutes();   // a silenced layer's send stays shut until it is heard again
    } catch (e) { console.warn('[lessen] live apply ' + f, e); }
  }
  let bankSaveT = null;
  // A SAVED PIECE IS EDITED AS A WORKING COPY: an edit marks it ● edited and the
  // saved version is untouched until Save (✓ Update this version, or ＋ Save as a
  // new version). Everything that edits a piece comes through here.
  // AUTOSAVE (2026-12-26, user: "it should auto save … remove save button"): every edit
  // is written to the Piece it belongs to, a moment after the last change (a slider
  // drag is one save). A Piece deleted while loaded stays loaded but is NOT saved
  // back (`cur.gone`) — Undo on the delete brings it, and saving, back.
  // ⚙ Config ▸ Autosave (`lessen.autosave`, on unless turned off). OFF = the way it was
  // before: Generate does not save, an edit marks a saved Piece ● edited, and ＋ Save
  // keeps it (as a new version, or ✓ Update).
  let autosaveOn = true;
  try { autosaveOn = localStorage.getItem('lessen.autosave') !== '0'; } catch (e) {}
  let autoT = null;
  // ── HEARD WHEN — every edit made while playing shows PENDING on its own control,
  // then NOW PLAYING at the moment it is actually heard (user, 2026-12-27). The control
  // is the one the user just touched (capture-phase `touch`); the moment it lands is
  // what the edit's path says (`hear.hint`, set by the writer that ran):
  //   'notes'   (default) the engine has already scheduled each layer up to its
  //             frontier (`E._v2Phase['v2:'+id].lastAt`, ~1.4 s ahead) — an edit is
  //             heard from there: that layer's frontier, or every layer's for a global one
  //   'now'     a level, pan, effect or mute — a short ramp, heard at once
  //   'bar'     a part swap (hands alternating, sections, fills) — the bar line after it
  //   'restart' a change that dips and restarts the piece — heard as it comes back up
  // keepSaved() is the commit: everything that edits a piece passes through it.
  const hear = { touch: null, hint: null, items: [], timer: null, el: null };
  function hearTouch(ev) {
    if (!playing) return;
    const t = ev.target; if (!t || !t.closest || t.closest('dialog, .edit-tabs, summary, .sec-tog, #ls-gen, #ls-play, #ls-layers')) return;
    const row = t.closest('.ctl') || t.closest('button'); if (!row) return;
    let name = '';
    const lab = row.classList.contains('ctl') && (row.querySelector(':scope > label') || row.querySelector('.sub-t'));
    if (lab) name = lab.textContent.trim();
    else name = (row.getAttribute('aria-label') || row.textContent || '').replace(/[■▶✕⤓●◐◑]/g, '').trim().slice(0, 24);
    if (!name) return;
    const ar = t.closest('.auto-row');
    if (ar) name = ar.dataset.name + (t.closest('.auto-del') ? ' removed' : t.closest('.auto-on') ? '' : ' · ' + name);
    else if (t.closest('#ls-auto-add')) name = 'New automation';
    const inLayer = !ar && !t.closest('.auto-add') && !!t.closest('#ls-ed, #ls-var-main');
    const L = inLayer ? selLayer() : null;
    hear.touch = { row, name: (L ? L.name + ' · ' : '') + name, lid: L ? L.id : null, t: performance.now(), fx: !!t.closest('.fx-block') };
    hear.hint = null;
  }
  function hearSoon(kind) { hear.hint = kind; }
  function frontierOf(id) {
    const ph = (E && E._v2Phase) || {}, now = Tone.now();
    const one = (x) => { const st = ph['v2:' + x]; return st && Number.isFinite(st.lastAt) ? st.lastAt : now + horizonSec(); };
    if (id != null) return Math.max(now, one(id));
    return Math.max(now, ...((cur && cur.cfg && cur.cfg.layers) || []).map((L) => one(L.id)));
  }
  function hearCommit() {
    const tc = hear.touch; hear.touch = null;
    const kind = hear.hint || (tc && tc.fx ? 'now' : 'notes'); hear.hint = null;
    if (!playing || !tc || performance.now() - tc.t > 1500 || !document.contains(tc.row)) return;
    const now = Tone.now();
    let at = kind === 'now' ? now + 0.06 : kind === 'restart' ? now + DIP_DOWN + 0.1 : frontierOf(tc.lid);
    if (kind === 'bar') { try { const g = barGrid(); if (Number.isFinite(g.anchor)) at = g.anchor + Math.ceil((frontierOf(null) - g.anchor) / g.barSec - 1e-6) * g.barSec; } catch (e) {} }
    hear.items = hear.items.filter((x) => x.row !== tc.row);
    hear.items.push({ row: tc.row, name: tc.name, at, state: 'pend', liveAt: 0 });
    hearPaint();
    if (!hear.timer) hear.timer = setInterval(hearPaint, 100);
  }
  function hearClear() {
    hear.items.forEach((x) => x.row.classList.remove('hear-pend', 'hear-live'));
    hear.items = []; clearInterval(hear.timer); hear.timer = null; hearPaint();
  }
  function hearPaint() {
    if (!hear.el) { hear.el = document.createElement('div'); hear.el.className = 'hear-strip'; hear.el.setAttribute('aria-live', 'polite'); document.body.appendChild(hear.el); }
    const now = playing ? Tone.now() : Infinity, wall = performance.now();
    hear.items.forEach((x) => { if (x.state === 'pend' && now >= x.at) { x.state = 'live'; x.liveAt = wall; } });
    hear.items = hear.items.filter((x) => { const keep = x.state === 'pend' || wall - x.liveAt < 1800; if (!keep) x.row.classList.remove('hear-pend', 'hear-live'); return keep; });
    hear.items.forEach((x) => { x.row.classList.toggle('hear-pend', x.state === 'pend'); x.row.classList.toggle('hear-live', x.state === 'live'); });
    hear.el.innerHTML = hear.items.map((x) => x.state === 'pend'
      ? '<span class="hi pend">◔ ' + esc(x.name) + ' <small>in ' + Math.max(0.1, x.at - now).toFixed(1) + ' s</small></span>'
      : '<span class="hi live">✓ ' + esc(x.name) + ' <small>now playing</small></span>').join('');
    hear.el.classList.toggle('on', hear.items.length > 0);
    if (!hear.items.length) { clearInterval(hear.timer); hear.timer = null; }
  }
  function keepSaved() {
    if (playing && hear.touch) hearCommit();
    if (cur && cur.meta && Number.isFinite(cur.meta.loud)) { delete cur.meta.loud; resetLoud(); }   // an edit changes the level — measure again
    try { $('ls-restore').disabled = !restorable(); } catch (e) {}   // any edit can make ↺ Restore meaningful
    if (!cur || cur.gone) return;
    if (!autosaveOn) {   // a saved Piece is edited as a working copy until ＋ Save
      if (!(cur.id && bank.some((b) => b.id === cur.id))) return;
      if (!cur.dirty) { cur.dirty = true; paintSaveBtn(); paintBank(); }
      return;
    }
    clearTimeout(autoT); autoT = setTimeout(autosaveNow, 600);
  }
  function setAutosave(on) {
    autosaveOn = !!on;
    try { localStorage.setItem('lessen.autosave', on ? '1' : '0'); } catch (e) {}
    if (on && cur && !cur.gone && (cur.dirty || !cur.id)) autosaveNow();   // whatever is open is kept now
    paint();
  }
  function paintAutosave() {
    $('ls-autosave').checked = autosaveOn;
    $('ls-autosave-hint').textContent = autosaveOn ? 'every piece you generate is in your Pieces, and edits save themselves'
      : 'nothing is kept until you press ＋ Save';
    $('ls-save').hidden = autosaveOn;
  }
  function flushSave() { if (autoT) { clearTimeout(autoT); autosaveNow(); } }   // before the loaded piece changes
  function autosaveNow() {
    autoT = null;
    if (!cur || cur.gone) return;
    const b = cur.id ? bank.find((x) => x.id === cur.id) : null;
    if (!b) { commitSave(cur.name, true); return; }
    b.name = cur.name || b.name;
    b.meta = clone(cur.meta); b.cfg = cur.cfg ? clone(cur.cfg) : null;
    if (cur.comp) b.comp = clone(cur.comp); else delete b.comp;
    storeBank();
    cur.dirty = false;
    paintBank();
  }
  function onEditorInput(ev) {
    const t = ev.target, L = selLayer(); if (!L || !t.dataset || !t.dataset.f) return;
    const f = t.dataset.f;
    if (t.type === 'range') {
      const v = +t.value; applyField(L, f, v);
      const out = t.parentNode.querySelector('.val'); if (out) out.textContent = v + (t.dataset.unit || '');
      if (/\.mix$/.test(f)) paintFxPicker();
    } else if (t.tagName === 'SELECT') {
      applyField(L, f, t.value);
      if (f === 'panMode') { applyField(L, 'space', t.value === 'pan' ? 0 : Math.max(0, +L.space || 0)); paintEditor(); }
    }
    keepSaved();
  }
  // the Edit ▾ list: grouped, effects that are on marked ●, and a line naming them
  function paintFxPicker() {
    const L = selLayer(); if (!L) return;
    const tabOf = (k) => FX_TABS.find((t) => t.k === k);
    $('ls-ed-fx').innerHTML = FX_GROUPS.map(([g, ks]) => '<optgroup label="' + esc(g) + '">' + ks.map((k) => {
      const t = tabOf(k);
      return '<option value="' + k + '"' + (k === selTab ? ' selected' : '') + '>' + t.lab + (isLit(L, t) ? '  ●' : '') + '</option>';
    }).join('') + '</optgroup>').join('');
    const on = FX_TABS.filter((t) => isLit(L, t)).map((t) => t.lab);
    $('ls-ed-on').textContent = on.length ? '● On: ' + on.join(' · ') : 'No effects on';
    $('ls-sum-fx').textContent = on.length ? on.join(' · ') : 'none on';
    // the Sound section's one-line summary carries them too, now they live inside it
    const ss = $('ls-sum-sound'); if (ss && !/ · fx /.test(ss.textContent)) ss.textContent += on.length ? ' · fx ' + on.length : '';
  }
  // write a Flux edit onto the piece and the sounding copy (read at the next pass)
  function fluxEdit(fn) {
    const L = selLayer(); if (!L) return;
    fn(L);
    if (playing) {
      try { const live = (E.getCfg().layers || []).find((x) => String(x.id) === String(L.id)); if (live) fn(live); } catch (e) {}
    }
    keepSaved();
    paintEditor();
  }
  function onChgClick(ev) {
    const b = ev.target.closest('button[data-chg]'); if (!b) return;
    fluxEdit((L) => writeChg(L, b.dataset.chg));
  }
  function onEditorClick(ev) {
    const L = selLayer(); if (!L) return;
    const tg = ev.target.closest('.tog');
    if (tg) { applyField(L, tg.dataset.f, !getPath(L, tg.dataset.f)); keepSaved(); paintEditor(); }
  }
  function onMute() {
    const L = selLayer(); if (!L) return;
    L.on = L.on === false;
    syncGates(0.02);   // sound first
    keepSaved();
    paintLayers();
  }
  function onSolo() {
    const L = selLayer(); if (!L) return;
    if (L.solo) delete L.solo; else L.solo = true;
    syncGates(0.02);   // sound first
    keepSaved();
    paintLayers();
  }
  // 🔒 Use snapshots, for the current composite (Advanced) or the one being built
  function onLayerClick(ev) {
    if (ev.target.closest('button[data-a="editcomp"]')) { editCurrent(true); return; }
    if (ev.target.closest('button[data-a="addlayer"]')) { openAddLayer(); return; }
    if (ev.target.closest('button[data-a="fromsaved"]')) { openLayerBank(); return; }
    const btn = ev.target.closest('button[data-lid]'); if (!btn || !cur) return;
    selId = btn.dataset.lid;
    paintLayers();
  }

  // ── VARIATION — one home for everything that changes as a piece plays ────────
  // The Variation tab: the piece's rows (Improvise, Intensity, Fills, Sections),
  // a matrix of every layer × every kind of change, and the selected layer's
  // controls. Stores, all on the piece:
  //   meta.var {fills: off|phrase|section, sections: bool}
  //   meta.rflux {id: 0–100}  RHYTHM FLUX — the chance per pass that the rhythm
  //                           itself shifts a step (a rotation, a pulse more or
  //                           less), always within a step of the written one and
  //                           drifting back
  //   meta.dev {id: true}     DEVELOP — the part is frozen into a MOTIF (`V2.capture`;
  //                           the generated part kept in meta.devOrig) and every
  //                           other pass plays it varied: sequenced up or down the
  //                           scale, inverted, displaced by an eighth, or reversed
  //   meta.secs {id: 'AB'}    the SECTIONS a layer plays in (absent = all)
  //   meta.twins {id: baseId} a layer's own version for other sections
  //   meta.fillId             the FILL layer: the beat's kit playing a fill, heard
  //                           only in fill bars (the beat drops back under it)
  // Rhythm flux and Develop rewrite the SOUNDING copy just before each pass
  // enters the engine's scheduling window (~1.4 s ahead — it recomputes a pass
  // every tick, so a rewrite lands from the next unscheduled note). Sections and
  // fills ride the same gates as Mute and Breaks, switched on bar lines.
  const VAR_COLS = [['flux', 'Repeats'], ['rf', 'Rhythm'], ['dev', 'Develop'], ['dyn', 'Dyn'], ['brk', 'Breaks'], ['in', 'Plays in']];
  const varOf = () => Object.assign({ fills: 'off', sections: false }, cur && cur.meta && cur.meta.var);
  function metaMap(k) { return (cur && cur.meta && cur.meta[k]) || {}; }
  const rfluxOf = (L) => metaMap('rflux')[L.id] | 0;
  const devOn = (L) => !!metaMap('dev')[L.id];
  function secsOf(L) { return metaMap('secs')[L.id] || ''; }
  function formLetters(meta) { const f = (meta || (cur && cur.meta) || {}).form; return f && f.order && f.lens ? [...new Set(f.order.split(''))] : []; }
  function segHtml(list, val, attr, dis) {
    return list.map(([id, lab]) => '<button type="button" class="' + (id === val ? 'sel' : '') + '" data-' + attr + '="' + id + '" role="radio" aria-checked="' + (id === val) + '"' + (dis ? ' disabled' : '') + '>' + lab + '</button>').join('');
  }
  const rfOk = (L) => !!(L && L.part && L.part.rhythm && (L.part.rhythm.kind === 'euclid' || (isKit(L) && L.part.rhythm.beat && Array.isArray(L.part.rhythm.beat.lanes))));
  const devOk = (L) => !!L && !isKit(L) && DEV_ROLES.includes(roleName(L));
  const isFill = (L) => !!(cur && cur.meta && L && cur.meta.fillId != null && String(cur.meta.fillId) === String(L.id));
  function paintVar() {
    const single = !!(cur && cur.cfg && !cur.comp);
    $('ls-var-none').hidden = !(cur && cur.comp);
    $('ls-var-main').hidden = !single;
    if (!single) return;
    paintAuto();
    const v = varOf(), letters = formLetters(), ls = cur.cfg.layers || [], beat = ls.some((L) => isKit(L) && !isFill(L));
    $('ls-var-fills').innerHTML = segHtml([['off', 'Off'], ['phrase', 'Phrases'], ['section', 'Sections']], v.fills, 'vf', !beat);
    $('ls-var-fills-hint').textContent = !beat ? 'this piece has no drums — add a Beat layer for fills'
      : ({ off: 'the drums play their pattern straight through', phrase: 'a fill in the last bar of every 4-bar phrase', section: 'a fill leading into each new section' + (letters.length > 1 ? '' : ' (with one progression: every 8 bars)') })[v.fills];
    $('ls-var-secs').innerHTML = segHtml([['same', 'Same'], ['vary', 'Each its own']], v.sections ? 'vary' : 'same', 'vs', letters.length < 2);
    $('ls-var-secs-hint').textContent = letters.length < 2 ? 'needs more than one progression — set Changes in ⚙ Config, then Generate'
      : v.sections ? 'each section brings its own bass figure and comp (′ in the matrix), and a part that only plays there' : 'every section uses the same parts';
    // the matrix
    const sel = selLayer();
    const cell = (L, k) => {
      if (k === 'flux') { const t = rpShort(L); return [t, !/^—|∞$/.test(t)]; }
      if (k === 'rf') return rfOk(L) ? (rfluxOf(L) ? [String(rfluxOf(L)), true] : ['—', false]) : ['', false];
      if (k === 'dev') return devOk(L) ? (devOn(L) ? ['On', true] : ['Off', false]) : ['', false];
      if (k === 'dyn') { const d = dynOf(L); return d ? [String(d), true] : ['Even', false]; }
      if (k === 'brk') { const b = breakOf(L); return b ? [b + '%', true] : ['—', false]; }
      if (isFill(L)) return ['fills', true];
      if (letters.length < 2) return ['', false];
      // the sections it plays in; ′ marks one where it plays its own version
      const sp = metaMap('secParts')[L.id] || {}, s = secsOf(L) || letters.join('');
      const vs = Object.keys(sp).length;
      return (secsOf(L) || vs) ? [s.split('').map((x) => x + (sp[x] ? '′' : '')).join(' '), true] : ['all', false];
    };
    $('ls-var-mx').innerHTML = '<div class="mx-h">Layer</div>' + VAR_COLS.map(([, lab]) => '<div class="mx-h">' + lab + '</div>').join('') +
      ls.map((L) => {
        const s = sel && String(sel.id) === String(L.id) ? ' mx-sel' : '';
        return '<button type="button" class="mx-n' + s + '" data-vl="' + esc(L.id) + '" style="--lc:' + layerColor(L) + '">' + esc(L.name) + '</button>' +
          VAR_COLS.map(([k]) => { const [t, on] = cell(L, k); return '<div class="mx-c' + (on ? ' on' : '') + s + '" data-vl="' + esc(L.id) + '">' + esc(t) + '</div>'; }).join('');
      }).join('');
    paintRpMacro(); paintRmap(true);
    paintVarSums();
    const vo = varOff();
    $('ls-var-on').innerHTML = segHtml([['on', 'On'], ['off', 'Off']], vo ? 'off' : 'on', 'von');
    $('ls-var-on-hint').textContent = vo ? 'off — every pass plays exactly as written: no new takes, drift, breaks, swells, fills, improvising or automation. Your settings below are kept for when it is back on.'
      : 'on — the piece moves as it plays, as set below';
    $('ls-var-main').classList.toggle('var-off', vo);
    // the selected layer
    $('ls-var-lay').hidden = !sel; if (!sel) return;
    $('ls-var-lay-h').textContent = sel.name; $('ls-var-lay').style.setProperty('--lc', layerColor(sel));
    paintRpLine(sel);
    $('ls-var-rf-row').hidden = !rfOk(sel);
    $('ls-var-rf').value = rfluxOf(sel); $('ls-var-rf-val').textContent = rfluxOf(sel) ? rfluxOf(sel) + '%' : 'Off';
    $('ls-var-dev-row').hidden = !devOk(sel);
    $('ls-var-dev').innerHTML = segHtml([['off', 'Off'], ['on', 'Develop']], devOn(sel) ? 'on' : 'off', 'vd');
    $('ls-var-dev-hint').textContent = devOn(sel) ? 'a motif that comes back varied — up or down the scale, inverted, shifted or reversed — every other pass'
      : 'off: Flux re-rolls the line; on: it becomes a motif that develops';
    const showIn = letters.length > 1 && !isFill(sel);
    $('ls-var-in-row').hidden = !showIn;
    if (showIn) {
      const s = secsOf(sel) || letters.join('');
      $('ls-var-in').innerHTML = letters.map((x) => '<button type="button" class="' + (s.includes(x) ? 'sel' : '') + '" data-sl="' + x + '" aria-pressed="' + s.includes(x) + '">' + x + '</button>').join('');
      const own = Object.keys(metaMap('secParts')[sel.id] || {});
      $('ls-var-in-hint').textContent = (s.length === letters.length ? 'plays in every section' : 'plays only in ' + s.split('').join(', ')) +
        (own.length ? ' — its own version in ' + own.join(', ') : '') +
        (metaMap('twins')[sel.id] != null ? ' — its own version of ' + ((cur.cfg.layers.find((x) => String(x.id) === String(metaMap('twins')[sel.id])) || {}).name || 'a layer') : '');
    }
  }
  // ── VARIATION ON / OFF (user, 2026-12-27: "turn all variation on/off at once … when off,
  // a written part repeats verbatim per pass"). `meta.varOff`, saved with the piece (and
  // carried to the next Generate). Off is an OVERLAY on the playing copy — nothing set in
  // the piece is changed, so On puts every setting back:
  //   · each layer holds its take (`chg.ev` 0), and voicings stop re-picking (`feel`)
  //   · rhythm drift, Develop's moves, breaks, intensity swells, fills, Improvise, the
  //     piano's alternating hands and automation all pause (their ticks ask `varOff()`)
  // Composition stays: the chords, the form and its sections, each layer's own part.
  // OFF BY DEFAULT (user, 2026-12-28): only an explicit `varOff: false` turns it on — a piece saved
  // before the switch existed has no value, and plays as written
  function isVarOff(meta) { return !!meta && meta.varOff !== false; }
  function varOff() { return !!(cur && !cur.comp && isVarOff(cur.meta)); }
  function varOverlay(cfg) {
    (cfg.layers || []).forEach((x) => {
      x.chg = { ev: 0 };
      if (x.part && x.part.pitch && x.part.pitch.feel) delete x.part.pitch.feel;
      x.velVar = 0; x.humanize = 0;   // per-note jitter rolled on the shared stream — not verbatim
    });
    cfg.ramps = [];
  }
  function setVarOff(off) {
    if (!cur || !cur.cfg || cur.comp || varOff() === !!off) return;
    cur.meta.varOff = !!off;
    if (playing) {
      try {
        const lc = E.getCfg();
        if (off) {
          varOverlay(lc);
          // back to the written state at once: the piece's rhythm, motif and chords
          (cur.cfg.layers || []).forEach((L) => eachLiveLayer(L.id, (x) => { if (L.part) { x.part.rhythm = clone(L.part.rhythm); if (L.part.notes) x.part.notes = clone(L.part.notes); } }));
          if (improvCfg().on && cur.cfg.prog) { lc.prog = Object.assign({}, lc.prog, { chords: clone(cur.cfg.prog.chords) }); }
          rampsOf().forEach((r) => { const k = autoKey(r); autoRestore(k.lid, k.key); });
          brk.resting = {}; syncGates(0.2);
        } else {
          (cur.cfg.layers || []).forEach((L) => eachLiveLayer(L.id, (x) => {
            if (L.chg) x.chg = clone(L.chg); else delete x.chg;
            if (L.part && L.part.pitch && x.part.pitch) { if (L.part.pitch.feel) x.part.pitch.feel = L.part.pitch.feel; else delete x.part.pitch.feel; }
            ['velVar', 'humanize'].forEach((k) => { if (L[k] !== undefined) x[k] = L[k]; else delete x[k]; });
          }));
          lc.ramps = clone(rampsOf());
        }
        E._cfg = E.getCfg();
        if (!off && rampsOf().some((r) => r.on)) _ambStartRampClock(E);
      } catch (e) { console.warn('[lessen] variation off', e); }
      resetSwaps(); resetPasses();
    }
    try { E._v2Verbatim = !!off; } catch (e) {}   // the engine replays each layer's first pass (verbatimSrc)
    keepSaved(); paintVar(); paintTabs();
  }
  // the Variation sections' one-line summaries (each section collapses to this)
  function paintVarSums() {
    const v = varOf(), im = improvCfg(), fx = fxOf(cur.meta), auto = rampsOf();
    $('ls-vs-form').textContent = (im.on ? 'Improvise' : 'Repeat') + (im.on && im.vary ? ' · varied lengths' : '') + ' · ' + (v.sections ? 'each section its own' : 'sections the same');
    $('ls-vs-energy').textContent = 'intensity ' + String(fx.intensity || 'flat').toLowerCase() + ' · ' + ({ off: 'no fills', phrase: 'fills every phrase', section: 'fills into sections' })[v.fills];
    const rp = cur.meta.rp == null ? 50 : cur.meta.rp;
    $('ls-vs-rep').textContent = (rp < 35 ? 'familiar' : rp > 65 ? 'restless' : 'balanced') + ' · a map of what repeats';
    const on = auto.filter((r) => r.on).length;
    $('ls-vs-auto').textContent = on ? on + (on === 1 ? ' moving' : ' moving') : 'nothing moving';
    const sel = selLayer();
    $('ls-vs-layers').textContent = sel ? sel.name + ' — how it repeats, develops, rests' : 'how each layer repeats, develops, rests';
  }
  // ── REPETITION — what comes back, and when (user, 2026-12-27) ─────────────────────
  // ONE SENTENCE PER LAYER, counted in that layer's own figures, so every setting means
  // the same thing on every layer ("every 4 passes" did not — a pass is the layer's own
  // part, so it was 4 bars on a bass and 64 on a melody):
  //   a [2-bar] figure · heard [4 times] · then [a new one | a variation] · [the same |
  //   a little different | loose] each time
  // The words are labels over the fields that already did this (save-compat):
  //   figure → `part.bars` (euclid lines; the grid per bar is kept), `meta.rep`
  //   times  → `chg.ev` (a "pass" IS one figure, so times = passes), 0 = forever
  //   then   → `chg.am` (100 = new, 40 = a variation of it)
  //   each   → `meta.rflux` (the rhythm shifts a step and drifts back)
  // OVERALL (`meta.rp`, Familiar ↔ Restless) sets every layer's sentence by role; a layer
  // you set yourself (`meta.rpOwn`) keeps its own until ↺ follows Overall again.
  // THE MAP draws the same arithmetic bar by bar (`paintRmap`): one block per figure,
  // its letter per take (a, a, b … or a, a′, a″ for variations), ⌁ for fills.
  const RP_FIG = [[1, '1 bar'], [2, '2 bars'], [4, '4 bars'], [8, '8 bars'], [0, 'the whole cycle']];
  const RP_TIMES = [[1, 'once'], [2, 'twice'], [3, '3 times'], [4, '4 times'], [6, '6 times'], [8, '8 times'], [0, 'forever']];
  const RP_THEN = [['new', 'a new one'], ['vary', 'a variation']];
  const RP_EACH = [[0, 'the same each time'], [25, 'a little different each time'], [55, 'loose each time']];
  const REP_VAL = { 1: 10, 2: 30, 4: 50, 8: 70, 0: 90 };
  function figOk(L) { return !!(L && L.part && L.part.kind === 'live' && L.part.rhythm && L.part.rhythm.kind === 'euclid' && !isKit(L) && !isDrone(L) && !isComp(L)); }
  function rpExempt(L, meta) { return isDrone(L) || isComp(L) || roleName(L) === 'piano' || !!((meta.dev || {})[L.id]) || !!((meta.rpOwn || {})[L.id]) || String(meta.fillId) === String(L.id); }
  function figBarsOf(L, cyc) { if (isKit(L) && !(L.part && L.part.bars > 1)) return 1; const b = +(L.part && L.part.bars) || 1; return Math.max(0.125, Math.min(b, cyc || b)); }
  function thenOf(L) { return amtOf(L) >= 70 ? 'new' : 'vary'; }
  function eachOf(L, meta) { const v = ((meta || cur.meta).rflux || {})[L.id] | 0; return v ? (v < 40 ? 25 : 55) : 0; }
  function writeFig(L, bars, cyc, meta) {
    const g = gridOf(L);
    L.part.bars = bars || Math.max(1, Math.min(64, cyc || 8)); delete L.partFor;
    if (g) writeGrid(L, g);   // the same notes per bar, over a longer or shorter figure
    meta.rep = Object.assign({}, meta.rep, { [L.id]: REP_VAL[bars] != null ? REP_VAL[bars] : 50 });
  }
  function writeTimes(L, n, then) {
    if (!n) { L.chg = Object.assign({}, L.chg, { ev: 0 }); delete L.chg.am; return; }
    L.chg = Object.assign({}, L.chg, { ev: n, am: then === 'vary' ? 40 : 100 });
  }
  function writeEach(L, v, meta) { meta.rflux = Object.assign({}, meta.rflux); if (v && rfOk(L)) meta.rflux[L.id] = v; else delete meta.rflux[L.id]; }
  // Overall → one layer's sentence. Roles lean: the foundation familiar, the lines restless.
  const RP_LEAN = { bass: -20, beat: -25, drums: -25, chords: -15, pad: -10, pulse: -5, arp: 0, melody: 10, line: 10, lead: 10 };
  function restlessFor(L, v) {
    const k = isKit(L) ? 'beat' : roleName(L), x = Math.max(0, Math.min(100, v + (RP_LEAN[k] || 0)));
    return {
      fig: x < 20 ? 1 : x < 40 ? 2 : x < 60 ? 4 : x < 80 ? 8 : 0,
      times: x < 15 ? 0 : x < 35 ? 8 : x < 55 ? 4 : x < 75 ? 2 : 1,
      then: x < 50 ? 'vary' : 'new',
      each: x < 30 ? 0 : x < 65 ? 25 : 55,
    };
  }
  function genRestless(mode, length) {
    if (length === 'loop') return 5 * irand(2, 5);
    const r = (GENRES[mode] && GENRES[mode].rp) || { ambient: [5, 9], lofi: [5, 8], jazzpiano: [11, 15], jazzcombo: [11, 15], backup: [6, 10] }[mode] || [7, 12];
    return 5 * irand(r[0], r[1]);
  }
  // write Overall onto every layer that follows it. `layers()` is re-read per layer —
  // `writeGrid` reaches the engine, and a getCfg replaces the objects under us.
  function applyRestless(meta, layers, cyc) {
    const ids = layers().map((L) => L.id);
    ids.forEach((id) => {
      const L = layers().find((x) => x.id === id); if (!L || rpExempt(L, meta)) return;
      const s = restlessFor(L, meta.rp == null ? 50 : meta.rp);
      if (figOk(L)) writeFig(L, s.fig, cyc, meta);
      const L2 = layers().find((x) => x.id === id) || L;
      writeTimes(L2, s.times, s.then);
      writeEach(L2, s.each, meta);
    });
  }
  // the playing engine takes the piece's figure, renewal and rhythm for each layer
  function mirrorLive(L) {
    eachLiveLayer(L.id, (x) => {
      x.part.bars = L.part.bars; x.part.rhythm = clone(L.part.rhythm); delete x.partFor;
      if (L.chg) x.chg = clone(L.chg); else delete x.chg;
    });
  }
  function setRestless(v) {
    if (!cur || !cur.cfg || cur.comp) return;
    cur.meta.rp = v;
    applyRestless(cur.meta, () => cur.cfg.layers || [], cycleOf(cur.cfg));
    if (playing) (cur.cfg.layers || []).forEach((L) => { if (!rpExempt(L, cur.meta)) mirrorLive(L); });
    keepSaved(); paintVar();
  }
  // one layer's own sentence (it stops following Overall)
  function rpEdit(fn) {
    const L = selLayer(); if (!L || !cur) return;
    cur.meta.rpOwn = Object.assign({}, cur.meta.rpOwn, { [L.id]: true });
    fn(L);
    if (playing) mirrorLive(L);
    keepSaved(); paintVar(); paintEditor();
  }
  function rpFollow() {
    const L = selLayer(); if (!L || !cur) return;
    if (cur.meta.rpOwn) delete cur.meta.rpOwn[L.id];
    applyRestless(cur.meta, () => (cur.cfg.layers || []).filter((x) => x.id === L.id), cycleOf(cur.cfg));
    if (playing) mirrorLive(L);
    keepSaved(); paintVar(); paintEditor();
  }
  function figLabel(b, cyc) { return b >= cyc ? 'the whole ' + cyc + '-bar cycle' : (b === 1 ? '1 bar' : (Math.round(b * 100) / 100) + ' bars'); }
  function rpShort(L) {
    if (isDrone(L)) return '— held';
    if (isComp(L)) return '1 × ∞';
    if (devOn(L)) return 'motif';
    const cyc = cycleOf(cur.cfg), b = figBarsOf(L, cyc), n = rateOf(L);
    return (b >= cyc ? 'cycle' : (Math.round(b * 100) / 100)) + ' × ' + (n ? n : '∞');
  }
  function paintRpLine(L) {
    const cyc = cycleOf(cur.cfg), b = figBarsOf(L, cyc), n = rateOf(L), own = !!metaMap('rpOwn')[L.id];
    const sel = (cls, list, val) => '<select class="sel rp-' + cls + '" aria-label="' + cls + '">' + list.map(([v, lab]) => '<option value="' + v + '"' + (String(v) === String(val) ? ' selected' : '') + '>' + esc(lab) + '</option>').join('') + '</select>';
    let say = '', hint = '';
    if (isDrone(L)) { say = '<b>holds</b> each chord as it comes — nothing to repeat'; }
    else if (isComp(L)) { say = 'a <b>1-bar</b> comp, the same every bar'; hint = 'its hits are in Edit ▸ Notes & rhythm'; }
    else if (devOn(L)) { say = 'a <b>' + figLabel(b, cyc) + '</b> motif, stated, then developed every other time'; hint = 'turn Develop off below to set how it repeats'; }
    else {
      const figVal = b >= cyc ? 0 : b, figList = RP_FIG.some(([v]) => v === figVal) ? RP_FIG : RP_FIG.concat([[figVal, figLabel(b, cyc)]]);
      say = 'a ' + (figOk(L) ? sel('fig', figList, figVal) : '<b>' + figLabel(b, cyc) + '</b>') + ' ' + (isKit(L) ? 'beat' : 'figure') +
        ', heard ' + sel('times', RP_TIMES, n) + (n ? ', then ' + sel('then', RP_THEN, thenOf(L)) : '') +
        (rfOk(L) ? ' · ' + sel('each', RP_EACH, eachOf(L)) : '');
      const span = n ? b * n : 0;
      hint = n ? 'something new every ' + (Math.round(span * 100) / 100) + (span === 1 ? ' bar' : ' bars') : 'the same figure all the way through';
      if (L.part.rhythm && L.part.rhythm.kind === 'drawn') hint += ' — its rhythm is written, so the notes change and the rhythm stays';
    }
    $('ls-rp-say').innerHTML = say;
    $('ls-rp-hint').innerHTML = esc(hint) + (own ? (hint ? ' · ' : '') + 'set by hand — <button type="button" class="rp-own" id="ls-rp-follow">↺ follow Overall</button>' : '');
  }
  function onRpSay(ev) {
    const t = ev.target; if (!t.classList || t.tagName !== 'SELECT') return;
    const v = t.value, cyc = cycleOf(cur.cfg);
    if (t.classList.contains('rp-fig')) rpEdit((L) => writeFig(L, +v, cyc, cur.meta));
    else if (t.classList.contains('rp-times')) rpEdit((L) => writeTimes(L, +v, thenOf(L)));
    else if (t.classList.contains('rp-then')) rpEdit((L) => writeTimes(L, rateOf(L), v));
    else if (t.classList.contains('rp-each')) rpEdit((L) => { writeEach(L, +v, cur.meta); if (!+v) eachLiveLayer(L.id, (x) => { x.part.rhythm = clone(L.part.rhythm); }); });
  }
  function paintRpMacro() {
    const v = cur.meta.rp == null ? 50 : cur.meta.rp, own = Object.keys(metaMap('rpOwn')).length;
    $('ls-rp-macro').value = v;
    $('ls-rp-macro-val').textContent = v < 35 ? 'Familiar' : v > 65 ? 'Restless' : 'Balanced';
    $('ls-rp-macro-hint').textContent = 'familiar: short figures, said many times ← → restless: long figures, soon replaced' +
      (own ? ' — ' + own + (own === 1 ? ' layer is' : ' layers are') + ' set by hand and keep their own' : '');
  }
  // ── THE MAP ────────────────────────────────────────────────────────────────
  // Bars across, layers down; one block per figure, lettered by take. The window is the
  // cycle (or 32 bars of it) the playhead is in. Breaks and Space are decided as they
  // play, so they are not drawn.
  const RM_MAX = 32;
  const rm = { start: -1, bar: -1, timer: null };
  function rmNowBar() {
    if (!playing || !cur || cur.comp) return null;
    try { const g = barGrid(); if (!Number.isFinite(g.anchor)) return null; const b = (Tone.now() - g.anchor) / g.barSec; return b >= 0 ? b : 0; } catch (e) { return null; }
  }
  function rmSections(total) {   // a letter for every bar, from the progression and the form
    const f = cur.meta.form, ch = (cur.cfg.prog && cur.cfg.prog.chords) || [], bpc = Math.max(1, cur.cfg.barsPerChord | 0 || 1);
    if (!f || !f.lens || !f.order || f.order.length < 2 || !ch.length) return null;
    const seq = []; f.order.split('').forEach((X) => { for (let k = 0; k < (f.plays[X] || 1); k++) for (let i = 0; i < (f.lens[X] || 0); i++) seq.push(X); });
    const out = []; let i = 0;
    while (out.length < total && i < 4096) { const c = ch[i % ch.length], n = c.bars > 0 ? c.bars : bpc; const X = seq.length ? seq[i % seq.length] : 'A'; for (let k = 0; k < n; k++) out.push(X); i++; }
    return out;
  }
  function paintRmap(force) {
    const host = $('ls-rmap'); if (!host || !cur || !cur.cfg || cur.comp) return;
    const cyc = Math.max(1, cycleOf(cur.cfg)), W = Math.min(cyc, RM_MAX), now = rmNowBar();
    const nb = now == null ? 0 : now;
    const start = cyc <= RM_MAX ? Math.floor(nb / cyc) * cyc : Math.floor(nb / RM_MAX) * RM_MAX;
    const bar = Math.floor(nb);
    if (!force && start === rm.start && bar === rm.bar) { rmPlayhead(now, start, W); return; }
    rm.start = start; rm.bar = bar;
    const secs = rmSections(start + W + 1), v = varOf(), ls = cur.cfg.layers || [];
    const pct = (b) => ((b - start) / W * 100);
    const block = (a, z, lab, cls, title) => '<div class="rm-b ' + (cls || '') + '" style="left:' + pct(a).toFixed(3) + '%;width:' + Math.max(0.5, pct(z) - pct(a)).toFixed(3) + '%"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(lab) + '</div>';
    const letterOf = (k) => String.fromCharCode(97 + (k % 26));
    const primes = (k) => (k ? ['′', '″', '‴'][Math.min(2, k - 1)] + (k > 3 ? k : '') : '');
    const rows = [];
    if (secs) {
      let h = '', a = start;
      for (let b = start; b <= start + W; b++) { const X = secs[b % secs.length], P = secs[a % secs.length]; if (b === start + W || X !== P) { h += block(a, b, P, '', 'section ' + P); a = b; } }
      rows.push('<div class="rm-row rm-sec"><div class="rm-l">Sections</div><div class="rm-t" style="--bw:' + (100 / W) + '%">' + h + '</div></div>');
    }
    const fillOn = v.fills !== 'off' && (cur.meta.fillId != null || cur.meta.fill);
    const isFillBar = (b) => {
      if (!fillOn || b < 3) return false;
      if (v.fills === 'phrase') return b % 4 === 3;
      const a = secs && secs[b % secs.length], z = secs && secs[(b + 1) % secs.length];
      return (a && z) ? a !== z : b % 8 === 7;
    };
    ls.forEach((L) => {
      if (isFill(L)) return;
      const vo = varOff(), fb = figBarsOf(L, cyc), n = (isComp(L) || vo) ? 0 : rateOf(L), am = amtOf(L), rf = vo ? 0 : rfluxOf(L), dev = !vo && devOn(L), only = secsOf(L), own = metaMap('secParts')[L.id] || {};
      let h = '', label = '';
      if (isDrone(L)) h = block(start, start + W, 'holds the chords', 'held');
      else {
        const p0 = Math.floor(start / fb + 1e-9);
        for (let p = p0; p * fb < start + W - 1e-9 && p < p0 + 400; p++) {
          const s = p * fb, a = Math.max(s, start), z = Math.min(s + fb, start + W);
          const X = secs ? secs[Math.floor(a + 1e-6) % secs.length] : null;
          if (only && X && !only.includes(X)) continue;
          if (isKit(L) && isFillBar(Math.floor(a + 1e-6)) && (cur.meta.fill ? String(cur.meta.fill.id) === String(L.id) || cur.meta.fillId != null : true)) { h += block(a, z, 'F', 'fill', 'a fill'); continue; }
          const take = n ? Math.floor(p / n) : 0, rep = n ? p % n : p;
          let lab = dev ? (p % 2 ? 'a*' : 'a') : (am >= 70 ? letterOf(take) : 'a' + primes(take));
          const cls = [(take % 2) ? 'alt' : '', s < start ? 'cont' : '', rf && rep > 0 ? 'vary' : '', X && own[X] ? 'own' : ''].join(' ');
          const title = (dev ? (p % 2 ? 'developed' : 'the motif') : (rep === 0 && p > 0 ? (am >= 70 ? 'a new figure' : 'a variation') : 'repeat ' + (rep + 1) + (n ? ' of ' + n : ''))) + (X && own[X] ? ' — its own ' + X + ' version' : '');
          h += block(a, z, s < start ? '' : lab, cls, title);
        }
      }
      if (now != null && !isDrone(L) && !dev) {
        const p = Math.floor(now / fb + 1e-9);
        if (n) { const k = (p % n) + 1, left = (p - (p % n) + n) * fb - now; label = k + '/' + n + ' · new in ' + Math.max(1, Math.ceil(left - 1e-6)); }
        else label = '×' + (p + 1) + ' · never new';
      } else if (!isDrone(L)) label = dev ? 'motif' : (fb >= cyc ? 'cycle' : (Math.round(fb * 100) / 100) + (fb === 1 ? ' bar' : ' bars')) + ' × ' + (n || '∞');
      rows.push('<div class="rm-row" style="--lc:' + layerColor(L) + '"><div class="rm-l">' + esc(L.name) + (label ? '<small>' + esc(label) + '</small>' : '') + '</div><div class="rm-t" style="--bw:' + (100 / W) + '%">' + h + '</div></div>');
    });
    host.innerHTML = rows.join('') + '<div class="rm-ph" id="ls-rm-ph"' + (now == null ? ' hidden' : '') + '></div>' +
      '<div class="rm-foot">' + (cyc > W ? 'bars ' + (start % cyc + 1) + '–' + (start % cyc + W) + ' of the ' + cyc + '-bar cycle' : 'the ' + cyc + '-bar cycle') +
      ' · a letter = one figure; a new letter = a new one; ′ = a variation; dashed = a little different; F = fill</div>';
    rmPlayhead(now, start, W);
  }
  function rmPlayhead(now, start, W) {
    const ph = $('ls-rm-ph'); if (!ph) return;
    if (now == null) { ph.hidden = true; return; }
    ph.hidden = false; ph.style.setProperty('--x', Math.max(0, Math.min(1, (now - start) / W)).toFixed(4));
  }
  function rmapStart() { if (!rm.timer) rm.timer = setInterval(rmTick, 200); }
  function rmTick() {
    if (!playing) { clearInterval(rm.timer); rm.timer = null; rm.start = -1; if (cur && !cur.comp && !$('ls-var-box').hidden) paintRmap(true); return; }
    if ($('ls-var-box').hidden || !cur || cur.comp) return;
    paintRmap(false);
  }
  // ── RHYTHM FLUX + DEVELOP, a pass at a time ───────────────────────────────
  const passSt = {};
  function resetPasses() { Object.keys(passSt).forEach((k) => { delete passSt[k]; }); }
  function horizonSec() { let m = 1; try { m = _ambHiddenMult() || 1; } catch (e) {} return 1.4 * m; }
  function passTick() {
    if (!playing || !cur || cur.comp || varOff()) return;
    const rf = metaMap('rflux'), dv = metaMap('dev');
    if (!Object.keys(rf).some((k) => rf[k] > 0) && !Object.keys(dv).some((k) => dv[k])) return;
    let lc; try { lc = E.getCfg(); } catch (e) { return; }
    const now = Tone.now(), H = horizonSec();
    (lc.layers || []).forEach((L) => {
      const piece = (cur.cfg.layers || []).find((x) => String(x.id) === String(L.id)); if (!piece) return;
      const r = rf[L.id] | 0, d = !!dv[L.id]; if (!r && !d) return;
      let cyc = 0; try { cyc = _v2.cycleSec(L, lc); } catch (e) { return; }
      const st = E._v2Phase && E._v2Phase['v2:' + L.id];
      const anchor = st && Number.isFinite(st.startAt) ? st.startAt : E._barGridAnchor;
      if (!(cyc > 0) || !Number.isFinite(anchor)) return;
      const edge = now + H, idx = Math.floor((edge - anchor) / cyc) + 1, B = anchor + idx * cyc;
      if (B - edge > 0.35 || passSt[L.id] === idx) return;   // the next pass is not about to be scheduled yet
      passSt[L.id] = idx;
      if (r && rfOk(L)) rhythmFlux(L, piece, r);
      if (d && piece.part && piece.part.kind === 'recorded') developPass(L, piece, idx);
    });
  }
  function rhythmFlux(L, piece, amt) {
    const base = piece.part.rhythm, rr = clone(L.part.rhythm);
    const back = () => { L.part.rhythm = clone(base); };
    if (Math.random() >= amt / 100) { if (JSON.stringify(rr) !== JSON.stringify(base) && Math.random() < 0.5) back(); return; }
    if (rr.kind === 'euclid') {
      const st = Math.max(1, rr.steps | 0), moves = [];
      if (Math.abs(((rr.rotate | 0) + 1) - (base.rotate | 0)) <= 2) moves.push(() => { rr.rotate = ((rr.rotate | 0) + 1) % st; });
      if (Math.abs(((rr.rotate | 0) - 1) - (base.rotate | 0)) <= 2) moves.push(() => { rr.rotate = ((rr.rotate | 0) - 1 + st) % st; });
      if ((rr.pulses | 0) + 1 <= Math.min(st, (base.pulses | 0) + 1)) moves.push(() => { rr.pulses = (rr.pulses | 0) + 1; });
      if ((rr.pulses | 0) - 1 >= Math.max(1, (base.pulses | 0) - 1)) moves.push(() => { rr.pulses = (rr.pulses | 0) - 1; });
      if (!moves.length) { back(); return; }
      pick(moves)(); L.part.rhythm = rr;
    } else if (rr.beat && Array.isArray(rr.beat.lanes)) {
      // the kit: a hat / percussion lane moves; the kick and the backbeat stay put
      const lanes = rr.beat.lanes, bl = base.beat.lanes, idxs = [2, 4, 5, 6, 7].filter((i) => lanes[i] && (lanes[i].p | 0) > 0);
      if (!idxs.length) return;
      const i = pick(idxs), e = Object.assign({}, lanes[i]), b0 = bl[i] || {};
      if (Math.random() < 0.5) e.r = Math.abs(((e.r | 0) + 1) - (b0.r | 0)) <= 2 ? (e.r | 0) + 1 : (b0.r | 0);
      else e.p = Math.max(1, Math.min(16, (e.p | 0) + pick([-1, 1])));
      if (Math.abs((e.p | 0) - (b0.p | 0)) > 2) e.p = b0.p;
      lanes[i] = e; L.part.rhythm = rr;
    }
  }
  // the scale, as a ladder of MIDI notes, for moving a motif by steps
  function scaleSnap(m, k) {
    for (const d of [0, -1, 1, -2, 2]) { const pc = ((m + d - k.kr) % 12 + 12) % 12; if (k.iv.includes(pc)) return m + d; }
    return m;
  }
  function scaleStep(m, steps, k) {
    let x = scaleSnap(m, k); const dir = steps > 0 ? 1 : -1;
    for (let s = 0; s < Math.abs(steps); s++) { do { x += dir; } while (!k.iv.includes(((x - k.kr) % 12 + 12) % 12)); }
    return x;
  }
  const DEV_MOVES = ['seqUp', 'seqDown', 'invert', 'displace', 'retro'];
  const devPlan = {};
  function developPass(L, piece, idx) {
    const notes = (piece.part.notes || []).map((n) => Object.assign({}, n)); if (!notes.length) return;
    if (idx % 2 === 0) { L.part.notes = notes; return; }   // the motif as stated
    const k = keyOf(E.getCfg()), bars = Math.max(0.125, +piece.part.bars || 1);
    const prev = devPlan[L.id]; let mv = pick(DEV_MOVES); if (mv === prev) mv = pick(DEV_MOVES); devPlan[L.id] = mv;
    let out = notes;
    if (mv === 'seqUp' || mv === 'seqDown') out = notes.map((n) => Object.assign(n, { midi: scaleStep(n.midi, mv === 'seqUp' ? 2 : -1, k) }));
    else if (mv === 'invert') { const m0 = notes[0].midi; out = notes.map((n) => Object.assign(n, { midi: scaleSnap(2 * m0 - n.midi, k) })); }
    else if (mv === 'displace') { const sh = 0.125 / bars; out = notes.map((n) => Object.assign(n, { t: (n.t + sh) % 1 })).sort((a, b) => a.t - b.t); }
    else if (mv === 'retro') { const ps = notes.map((n) => n.midi).reverse(); out = notes.map((n, i) => Object.assign(n, { midi: ps[i] })); }
    L.part.notes = out;
  }
  // DEVELOP on / off: freeze the generated part into a motif (and keep the part to go back to)
  // THE MOTIF IS THE PLAIN LINE: phrasing (space, bursts, gestures) is set aside while
  // it is captured and stays a live stage on top. Captured with it, the bursts were
  // BAKED IN — the same note hammered on every pass, even with Bursts off (2026-12-27).
  function devCapture(engineLayer) {
    const orig = clone(engineLayer.part), held = {};
    ['flourish', 'breath', 'phrasing'].forEach((k) => { if (engineLayer[k] !== undefined) { held[k] = engineLayer[k]; delete engineLayer[k]; } });
    let ok = false; try { ok = _v2.capture(E, engineLayer); } catch (e) { ok = false; }
    Object.keys(held).forEach((k) => { engineLayer[k] = held[k]; });
    if (ok && engineLayer.part) cleanMotif(engineLayer.part);
    return ok && engineLayer.part && (engineLayer.part.notes || []).length ? { orig, part: clone(engineLayer.part) } : null;
  }
  // one note per pitch per 32nd: the same key struck twice that close is a burst that got
  // recorded, never a written figure (keeps the longer of the two)
  function cleanMotif(part) {
    const ns = (part && part.notes) || []; if (ns.length < 2) return false;
    const thr = 1 / (32 * Math.max(0.125, +part.bars || 1)), out = [];
    ns.slice().sort((a, b) => a.t - b.t).forEach((n) => {
      const prev = out.slice().reverse().find((x) => x.midi === n.midi && n.t - x.t < thr);
      if (prev) { if ((n.dur || 0) > (prev.dur || 0)) prev.dur = n.dur; return; }
      out.push(Object.assign({}, n));
    });
    if (out.length === ns.length) return false;
    part.notes = out; return true;
  }
  function setDevelop(L, on) {
    if (!cur || !L) return;
    const m = cur.meta;
    if (on) {
      if (!playing) setEngineCfg(clone(cur.cfg));
      const eng = (E.getCfg().layers || []).find((x) => String(x.id) === String(L.id)); if (!eng) return;
      const res = devCapture(eng);
      if (!res) { toast('Nothing to develop yet — this layer has no notes'); return; }
      L.part = clone(res.part);
      m.dev = Object.assign({}, m.dev, { [L.id]: true }); m.devOrig = Object.assign({}, m.devOrig, { [L.id]: res.orig });
    } else {
      const o = m.devOrig && m.devOrig[L.id];
      if (o) { L.part = clone(o); eachLiveLayer(L.id, (x) => { x.part = clone(o); }); }
      if (m.dev) delete m.dev[L.id]; if (m.devOrig) delete m.devOrig[L.id];
    }
    delete passSt[L.id];
    keepSaved(); paintVar(); paintEditor();
  }
  function eachLiveLayer(id, fn) { if (!playing) return; try { (E.getCfg().layers || []).forEach((x) => { if (String(x.id) === String(id)) fn(x); }); } catch (e) {} }
  // ── SECTIONS + FILLS: who plays, switched on bar lines ───────────────────────
  function barGrid() {
    const bq = (() => { try { return _ambBarQ() || 4; } catch (e) { return 4; } })();
    return { anchor: E._barGridAnchor, barSec: bq * 60 / Math.max(20, +cur.meta.bpm || 120) };
  }
  function fillBarAt(barStart, g) {
    if (varOff()) return false;
    const v = varOf(); if (v.fills === 'off' || (cur.meta.fillId == null && !cur.meta.fill)) return false;
    const b = Math.round((barStart - g.anchor) / g.barSec);
    if (b < 3) return false;
    if (v.fills === 'phrase') return b % 4 === 3;
    const a = slotLetterAt(barStart + 0.01), z = slotLetterAt(barStart + g.barSec + 0.01);
    return (a && z) ? a !== z : b % 8 === 7;
  }
  // which layers sit out at `at`: those not in this section, and the fill layer outside fill bars
  function outAt(at, fillBar) {
    const out = {}, letter = slotLetterAt(at), secs = metaMap('secs'), letters = formLetters();
    (cur.cfg.layers || []).forEach((L) => {
      if (isFill(L)) { if (!fillBar) out[L.id] = 1; return; }
      const s = secs[L.id];
      // (a layer whose sections are not in this form — Keep layers over new chords — plays everywhere)
      if (s && letter && !s.includes(letter) && [...s].some((x) => letters.includes(x))) out[L.id] = 1;
    });
    return out;
  }
  function secFillTick() {
    if (!playing || !cur || cur.comp || !cur.cfg) return;
    const g = barGrid(); if (!Number.isFinite(g.anchor)) return;
    const now = Tone.now(), B = g.anchor + Math.ceil((now - g.anchor) / g.barSec - 1e-6) * g.barSec;
    if (B - now > 0.9 || brk.barAt === B) return;
    brk.barAt = B;
    const fb = fillBarAt(B, g), was = brk.out, next = outAt(B + 0.02, fb);
    (cur.cfg.layers || []).forEach((L) => {
      const o0 = !!was[L.id], o1 = !!next[L.id];
      if (o0 === o1 || L.on === false || (anySolo() && !L.solo) || brk.resting[L.id]) return;
      if (o1) { setGate(L, false, 0.06, B - 0.06); brk.closeAt[L.id] = B; } else setGate(L, true, 0.015, B - 0.005);
    });
    brk.out = next;
    // the beat steps back under a fill, and comes back after it
    const fbWas = !!brk.fillBar;
    if (fb !== fbWas) (cur.cfg.layers || []).forEach((L) => { if (isKit(L) && !isFill(L) && audible(L)) { try { _ambGateRamp(E, gateKey(L.id), fb ? 0.35 : 1, B - 0.02, 0.04); } catch (e) {} } });
    brk.fillBar = fb;
    setTimeout(paintRests, Math.max(0, (B - now) * 1000));
  }
  // SECTIONS ▸ Each its own: for every section after A, the bass plays its own figure,
  // a comp its own grid, and one lead line plays only there. NO EXTRA LAYERS
  // (2026-12-26, "playback on phone is very glitchy" — the flight log measured
  // 10 active layers and the context rendering 0.75–0.85 s a second: every
  // twin was a whole chain running silent). A section's version is stored as
  // PARTS (`meta.secParts` {layer id: {B: {rhythm, pitch, shape}}}) and written
  // onto the one sounding layer just before that section's bar line enters the
  // engine's scheduling window (`partSwapTick`). Built on the ENGINE's config,
  // every read fresh (its normalize replaces objects on each getCfg).
  function buildSections(meta, mode) {
    const letters = formLetters(meta); if (letters.length < 2) return;
    const parts = {}, secs = {};
    const byRole = (r) => (E.getCfg().layers || []).find((L) => roleName(L) === r && !isKit(L) && L.part);
    const P = (L) => ({ rhythm: clone(L.part.rhythm), pitch: clone(L.part.pitch || {}), shape: clone(L.part.shape || {}) });
    letters.slice(1).forEach((X, xi) => {
      const bass = byRole('bass');
      if (bass) { const t = clone(bass); writeBassFigure(t, mode, bassFigOf(bass)); parts[bass.id] = Object.assign(parts[bass.id] || {}, { [X]: P(t) }); }
      const comp = ['chords', 'pulse', 'arp'].map(byRole).find((L) => L && L.part.rhythm && L.part.rhythm.kind === 'euclid');
      if (comp && xi === 0) {
        const t = clone(comp), r = t.part.rhythm;
        const g = (() => { try { return _v2.speedOf(t); } catch (e) { return 8; } })();
        try { _v2.setSpeed(E, t, g >= 12 ? 8 : 16, Math.min(0.9, ((r.pulses | 0) / Math.max(1, r.steps | 0)) + 0.15)); } catch (e) {}
        parts[comp.id] = Object.assign(parts[comp.id] || {}, { [X]: P(t) });
      }
      const lead = DEV_ROLES.map(byRole).find((L) => L && !parts[L.id] && !secs[L.id]);
      if (lead && xi === 0) secs[lead.id] = X;   // the line that only comes in for this section
    });
    meta.secParts = parts; meta.secs = secs; meta.twins = {};
  }
  // FILLS: the beat's own lanes swapped for a fill pattern in fill bars (`meta.fill`
  // {id, lanes}) — the same layer, so no second kit running
  function makeFill(meta) {
    const beat = (E.getCfg().layers || []).find((L) => isKit(L) && L.part && L.part.rhythm && L.part.rhythm.beat); if (!beat) return;
    const lanes = clone(beat.part.rhythm.beat.lanes || []);
    while (lanes.length < 8) lanes.push({});
    // kick and hat KEEP their own pattern (a fill replacing them hid your edits for a bar);
    // the snare rolls and the toms run down the kit
    lanes[1] = Object.assign({}, lanes[1], { p: pick([6, 7, 8]), r: pick([2, 4, 8]) });   // snare: the roll
    lanes[5] = Object.assign({}, lanes[5], { p: pick([3, 4, 5]), r: pick([9, 10, 11]) });  // toms (lane 5): down the kit
    meta.fill = { id: beat.id, lanes };
  }
  // the part a layer should play for the bar at `letter` (null = its own)
  function wantedPart(L, letter, fillBar, barIdx) {
    const base = wantedPart0(L, letter, fillBar);
    if (varOff()) return base;
    // ⇅ ALTERNATING HANDS (`meta.handsAlt` {id: bars | 'sec'}): melody over, then bass under
    const alt = metaMap('handsAlt')[L.id];
    if (alt == null || !(L.part && L.part.pitch && L.part.pitch.kind === 'mixed')) return base;
    const under = alt === 'sec' ? (letter === 'B' || letter === 'D') : (Math.floor((barIdx | 0) / Math.max(1, +alt || 4)) % 2 === 1);
    const pitch = Object.assign(clone((base && base.pitch) || L.part.pitch), { lineUp: under ? -2 : 1 });
    return Object.assign({}, base || {}, { pitch });
  }
  function wantedPart0(L, letter, fillBar) {
    const f = cur.meta.fill;
    if (fillBar && f && String(f.id) === String(L.id) && L.part && L.part.rhythm && L.part.rhythm.beat) {
      return { rhythm: Object.assign(clone(L.part.rhythm), { beat: Object.assign({}, L.part.rhythm.beat, { lanes: clone(f.lanes) }) }) };
    }
    const sp = metaMap('secParts')[L.id];
    return (sp && letter && sp[letter]) ? sp[letter] : null;
  }
  const swap = { applied: {}, bar: null };
  function resetSwaps() { swap.applied = {}; swap.bar = null; hearSoon('bar'); }
  function partSwapTick() {
    if (!playing || !cur || cur.comp || !cur.cfg) return;
    if (!Object.keys(metaMap('secParts')).length && !cur.meta.fill && !Object.keys(metaMap('handsAlt')).length) return;
    const g = barGrid(); if (!Number.isFinite(g.anchor)) return;
    const now = Tone.now(), edge = now + horizonSec();
    const B = g.anchor + Math.ceil((edge - g.anchor) / g.barSec - 1e-6) * g.barSec, lead = B - edge;
    if (lead > 0.6 || swap.bar === B) return;   // the bar line enters the scheduling window `lead` s from now
    swap.bar = B;
    const letter = slotLetterAt(B + 0.02), fb = fillBarAt(B, g), writes = [], barIdx = Math.round((B - g.anchor) / g.barSec);
    (cur.cfg.layers || []).forEach((L) => {
      const want = wantedPart(L, letter, fb, barIdx), key = want ? JSON.stringify(want) : 'own';
      if ((swap.applied[L.id] || 'own') !== key) writes.push([L, want, key]);
    });
    if (!writes.length) return;
    setTimeout(() => {
      if (!playing) return;
      writes.forEach(([L, want, key]) => {
        eachLiveLayer(L.id, (x) => {
          const src = want || { rhythm: L.part.rhythm, pitch: L.part.pitch, shape: L.part.shape };
          ['rhythm', 'pitch', 'shape'].forEach((k) => { if (src[k]) x.part[k] = clone(src[k]); });
        });
        swap.applied[L.id] = key;
      });
    }, Math.max(0, (lead - 0.03) * 1000));
  }
  // the piece's Fills / Sections switched from the tab: rebuilt on the piece, heard from a restart
  function rebuildVar(fn) {
    smoothly(() => {
      const was = playing; if (playing) stop();
      setEngineCfg(clone(cur.cfg));
      fn();
      cur.cfg = clone(E.getCfg());
      ensureVibPatches(cur.cfg); warmPiece(cur);
      keepSaved();
      if (was) play({ fadeIn: true }); else paint();
    });
  }
  function dropLayers(ids) {
    const lc = E.getCfg(); lc.layers = (lc.layers || []).filter((L) => !ids.some((id) => String(id) === String(L.id)));
  }
  function setFills(mode) {
    if (!cur || !cur.cfg) return;
    rebuildVar(() => {
      const m = cur.meta;
      m.var = Object.assign(varOf(), { fills: mode });
      if (m.fillId != null) { dropLayers([m.fillId]); delete m.fillId; }   // a Fill LAYER (Pieces from before) goes either way
      if (mode === 'off') delete m.fill; else if (!m.fill) makeFill(m);
    });
  }
  function setSections(on) {
    if (!cur || !cur.cfg || formLetters().length < 2) return;
    rebuildVar(() => {
      const m = cur.meta;
      m.var = Object.assign(varOf(), { sections: on });
      dropLayers(Object.keys(m.twins || {})); m.secs = {}; m.twins = {}; m.secParts = {};
      if (on) buildSections(m, m.mode);
    });
  }
  // generation: the variation a new piece starts with (on the ENGINE's layers)
  function genVariation(meta, mode, length) {
    const fresh = () => E.getCfg().layers || [];
    const beat = fresh().some(isKit), letters = formLetters(meta);
    meta.var = { fills: 'off', sections: false };
    if (length !== 'loop' && mode !== 'ambient' && beat) meta.var.fills = letters.length > 1 ? pick(['phrase', 'section', 'section']) : pick(['phrase', 'phrase', 'off']);
    if (letters.length > 1 && Math.random() < (length === 'song' ? 0.7 : 0.5)) { meta.var.sections = true; buildSections(meta, mode); }
    if (meta.var.fills !== 'off') { makeFill(meta); if (!meta.fill && meta.fillId == null) meta.var.fills = 'off'; }   // no fill could be made (Jazz's swung kit) — say so
    meta.rflux = {}; meta.dev = {}; meta.devOrig = {};
    if (length === 'loop') return;
    fresh().map((L) => L.id).forEach((id) => {
      const L = fresh().find((x) => x.id === id); if (!L || String(id) === String(meta.fillId)) return;
      const r = roleName(L);
      if (rfOk(L) && ['beat', 'pulse', 'arp'].includes(r) && Math.random() < 0.35) meta.rflux[id] = 5 * irand(4, 8);
      if (devOk(L) && r === 'melody' && Math.random() < 0.5) {
        const res = devCapture(L);
        if (res) {
          const L2 = fresh().find((x) => x.id === id); if (L2) L2.part = clone(res.part);   // land it on the stored layer
          meta.dev[id] = true; meta.devOrig[id] = res.orig;
        }
      }
    });
  }

  // ── LAYER BANK — layers kept on their own, to add to any piece ──────────────────
  // `lessen.layers.v1`: [{id, name, created, from (the piece it came from), cyc (that
  // piece's chord cycle, bars), layer (the layer, cloned), meta (its Lessen settings:
  // dyn, rep, rflux, dev, devOrig, breaks)}]. ⤓ Save in the layer editor keeps one;
  // ⤒ Saved layers (beside ＋ Add layer) adds one to the piece open: a new id, a part
  // that ran the old piece's whole cycle runs this one's, a following drone re-counts
  // its changes, and it takes this piece's Pump. Recorded parts carry the key they
  // were written in, so the engine moves them into this piece's.
  function storeLbank() { try { localStorage.setItem(LBANK_KEY, JSON.stringify(lbank)); return true; } catch (e) { toast('Could not save — this browser’s storage is full.'); return false; } }
  function saveLayerToBank(L, name) {
    if (!cur || !L) return;
    const pick1 = (k) => { const m = cur.meta[k]; return m && m[L.id] != null ? clone(m[L.id]) : undefined; };
    const meta = {}; ['dyn', 'rep', 'rflux', 'dev', 'devOrig', 'breaks'].forEach((k) => { const v = pick1(k); if (v !== undefined) meta[k] = v; });
    lbank.unshift({ id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, created: Date.now(), from: cur.name || '',
      cyc: cycleOf(cur.cfg), layer: clone(L), meta });
    if (storeLbank()) { toast('“' + name + '” is in your saved layers'); paintLayers(); }
  }
  function onKeepLayer() {
    const L = selLayer(); if (!L || !cur) return;
    dlgMode = 'layer';
    const dlg = $('ls-dlg'), inp = $('ls-dlg-name');
    $('ls-dlg-title').textContent = 'Save this layer';
    $('ls-dlg-hint').hidden = false; $('ls-dlg-hint').textContent = 'It goes to your saved layers — add it to any piece from ⤒ Saved layers.';
    $('ls-dlg-update').hidden = true; $('ls-dlg-ok').textContent = 'Save layer';
    inp.value = L.name + ' — ' + soundLabel(L);
    if (typeof dlg.showModal === 'function') { dlg.showModal(); setTimeout(() => { inp.focus(); inp.select(); }, 0); }
    else { const v = prompt('Save this layer as', inp.value); if (v != null) saveLayerToBank(L, String(v).trim() || L.name); }
  }
  function openLayerBank() {
    paintLayerBank();
    const d = $('ls-lbank'); if (typeof d.showModal === 'function') d.showModal();
  }
  function paintLayerBank() {
    const single = !!(cur && cur.cfg && !cur.comp), full = single && (cur.cfg.layers || []).length >= MAX_LAYERS;
    $('ls-lbank-sub').textContent = !single ? 'open a piece (not a composite) to add one' : full ? 'this piece has ' + MAX_LAYERS + ' layers — remove one first' : 'add one to “' + (cur.name || 'this piece') + '”';
    $('ls-lbank-list').innerHTML = lbank.length ? lbank.map((e) => {
      const L = e.layer || {};
      return '<div class="lb" style="--lc:' + layerColor(L) + '" data-lb="' + esc(e.id) + '"><div class="lb-t"><span class="lb-n">' + esc(e.name) + '</span>' +
        '<span class="lb-i">' + esc((L.name || '') + ' · ' + soundLabel(L) + (e.from ? ' · from ' + e.from : '')) + '</span></div>' +
        '<button type="button" class="btn" data-lba="add"' + (single && !full ? '' : ' disabled') + '>＋ Add</button>' +
        '<button type="button" class="btn sq" data-lba="del" aria-label="Delete ' + esc(e.name) + '">🗑</button></div>';
    }).join('') : '<div class="hint">No saved layers yet — open a layer and press ⤓ Save.</div>';
  }
  function addSavedLayer(e) {
    if (!cur || !cur.cfg || cur.comp || !e) return;
    if ((cur.cfg.layers || []).length >= MAX_LAYERS) return;
    if (!playing) setEngineCfg(clone(cur.cfg));
    const T = _v2.addDefault(E); if (!T) { toast('Could not add the layer'); return; }
    const lc = E.getCfg(), tl = (lc.layers || []).find((x) => x.id === T.id) || T, id = tl.id;
    const taken = new Set((lc.layers || []).filter((x) => x.id !== id).map((x) => String(x.name || '')));
    let nm = (e.layer && e.layer.name) || 'Layer', k = 2; const base = nm; while (taken.has(nm)) nm = base + ' ' + (k++);
    Object.keys(tl).forEach((key) => { delete tl[key]; });
    Object.assign(tl, clone(e.layer), { id, name: nm, on: true }); delete tl.solo; delete tl.partFor;
    // fit it to this piece: a part as long as the old piece's cycle runs this one's
    const cyc = cycleOf(lc);
    if (tl.part && e.cyc && Math.abs((+tl.part.bars || 0) - e.cyc) < 1e-6) tl.part.bars = cyc;
    if (isDrone(tl) && motionOf(tl) !== 'hold') writeMotion(tl, motionOf(tl), lc);
    writePump(tl, fxOf(cur.meta).pump);
    ensureVibPatch(tl.instrument && tl.instrument.tone);
    const m = cur.meta;
    Object.keys(e.meta || {}).forEach((key) => { m[key] = Object.assign({}, m[key], { [id]: clone(e.meta[key]) }); });
    if (playing) { try { _ambSyncModsSoon(E); } catch (x) {} }
    cur.cfg.layers = (cur.cfg.layers || []).concat([clone(tl)]);
    selId = id;
    warmPiece(cur); keepSaved(); paint(); paintLayerBank();
    toast('Added ' + nm + ' — ' + e.name);
  }
  // ── ＋ ADD LAYER / ✕ REMOVE ─────────────────────────────────────────────────
  // Add makes ONE new layer the way Generate does (`addLayer`: a role, an
  // instrument from the piece's palette, its rests, Flux and Motion) and finishes
  // it the same way (stereo place, EQ carve / echo, the piece's Pump). It prefers
  // a role the piece does not have yet; Ambient pieces get no drums, and a piece
  // keeps one beat. While playing it joins the sounding copy and comes in on its
  // next cycle. Remove fades the layer out first; Undo puts it back where it was.
  const ADD_AMBIENT = ['ambience', 'drone', 'melody', 'line', 'arp', 'chords', 'loop'];
  // ＋ ADD LAYER — pick its KIND (user, 2026-12-27); everything else is generated in the
  // piece's style and palette, exactly as Generate makes that role. 🎲 Surprise me = the
  // old random pick (a kind the piece does not have yet, in keeping with its style).
  const ADD_KINDS = [['beat', 'drums — a groove'], ['bass', 'the low line under the chords'], ['chords', 'held chords, struck on the beat'],
    ['melody', 'a lead tune'], ['line', 'a second tune that answers'], ['arp', 'the chords as a rolling pattern'],
    ['pulse', 'a steady repeating figure'], ['piano', 'one pianist — chords and a line'], ['ambience', 'a wash of texture'],
    ['drone', 'long notes under everything'], ['loop', 'a recording — a beat loop locked to the tempo, or an ambient bed']];
  function openAddLayer() {
    if (!cur || !cur.cfg || cur.comp) return;
    const full = (cur.cfg.layers || []).length >= MAX_LAYERS;
    $('ls-addl-sub').textContent = full ? 'this piece has ' + MAX_LAYERS + ' layers — remove one first' : 'pick what it plays — its sound and pattern are made fresh';
    const have = new Set((cur.cfg.layers || []).map((L) => (isKit(L) ? 'beat' : roleName(L))));
    $('ls-addl-list').innerHTML = '<button type="button" class="addk any" data-kind=""' + (full ? ' disabled' : '') + '><b>🎲 Surprise me</b><span>a kind this piece does not have yet</span></button>' +
      ADD_KINDS.filter(([k]) => STYLE[k]).map(([k, d]) => '<button type="button" class="addk" data-kind="' + k + '" style="--lc:' + (ROLE_COL[k] || 'var(--dim)') + '"' + (full ? ' disabled' : '') + '><b>' + esc(STYLE[k].name) + '</b><span>' + esc(d) + (have.has(k) ? ' · has one' : '') + '</span></button>').join('') +
      // YOUR SAVED LAYERS — the one place to add any layer (the separate ⤒ Saved chip is gone)
      '<div class="addk-h">Your saved layers</div>' +
      (lbank.length ? lbank.map((e) => { const L = e.layer || {};
        return '<button type="button" class="addk" data-lbadd="' + esc(e.id) + '" style="--lc:' + layerColor(L) + '"' + (full ? ' disabled' : '') + '><b>' + esc(e.name) + '</b><span>' + esc((L.name || '') + ' · ' + soundLabel(L) + (e.from ? ' · from ' + e.from : '')) + '</span></button>'; }).join('') +
        '<button type="button" class="addk any" data-lbmanage="1"><b>Manage saved layers</b><span>see them all, delete ones you no longer need</span></button>'
        : '<div class="addk-empty">None yet — select a layer and press ⤓ Save to keep it here for any piece.</div>');
    const d = $('ls-addl'); if (typeof d.showModal === 'function') d.showModal(); else addRandomLayer();
  }
  function addRandomLayer(kind) {
    if (!cur || !cur.cfg || cur.comp) return;
    const m = cur.meta, ls = cur.cfg.layers || [];
    if (ls.length >= MAX_LAYERS) return;
    const have = new Set(ls.map(roleName)), hasBeat = ls.some(isKit);
    const pool = (m.mode === 'ambient' ? ADD_AMBIENT : m.mode === 'backup' ? BACKUP_ROLES : Object.keys(STYLE)).filter((k) => !(k === 'beat' && hasBeat));
    const fresh = pool.filter((k) => !have.has(k));
    const k = kind && STYLE[kind] ? kind : pick(fresh.length ? fresh : pool);
    const pal = PALETTES[m.palette] ? m.palette : 'electronic';
    if (!playing) setEngineCfg(clone(cur.cfg));   // the builders write the engine's config
    let L = null;
    try { L = addLayer(k, m.length, m.mode, pal, 'normal'); } catch (e) { console.warn('[lessen] add layer', e); }
    if (!L) { toast('Could not add a layer'); return; }
    const live = ((E.getCfg().layers) || []).find((x) => x.id === L.id) || L;
    placeStereo([live], m.mode).forEach(([x, mo, v]) => { x.panMode = mo; x.space = v; });
    m.dyn = Object.assign({}, m.dyn, finishLayers([live], pal, m.mode, m.mood, cycleOf(cur.cfg)));
    m.rep = Object.assign({}, m.rep, repOut);
    m.poly = Object.assign({}, m.poly, polyOut);
    writePump(live, fxOf(m).pump);
    ensureVibPatch(live.instrument && live.instrument.tone);
    cur.cfg.layers = ls.concat([clone(live)]);
    // it swings with the band, not by its own roll
    { const was = ls.map((x) => +x.swing || 0).filter((v) => v > 50); const NL = cur.cfg.layers[cur.cfg.layers.length - 1];
      if (was.length) { NL.swing = was[0]; if (NL.part) NL.part.timing = Object.assign({}, NL.part.timing, { swingDiv: 8 }); eachLiveLayer(NL.id, (x) => { x.swing = NL.swing; x.part.timing = clone(NL.part.timing); }); } }
    // it repeats the way the piece does (Variation ▸ Repetition ▸ Overall)
    try {
      const nid = live.id;
      applyRestless(m, () => (cur.cfg.layers || []).filter((x) => x.id === nid), cycleOf(cur.cfg));
      if (playing) { const P = cur.cfg.layers.find((x) => x.id === nid); if (P) mirrorLive(P); }
    } catch (e) { console.warn('[lessen] add layer repetition', e); }
    if (playing) { try { _ambSyncModsSoon(E); } catch (e) {} }
    selId = live.id;
    warmPiece(cur); keepSaved(); paint();
    toast('Added ' + live.name + ' — ' + soundLabel(live));
  }
  function removeLayer(L) {
    if (!cur || !cur.cfg || !L) return;
    const c = cur, ls = c.cfg.layers || [];
    if (ls.length <= 1) { toast('A piece needs at least one layer'); return; }
    const idx = ls.indexOf(L); if (idx < 0) return;
    const brkWas = c.meta.breaks && c.meta.breaks[L.id];
    const liveOut = () => { try { const lc = E.getCfg(); lc.layers = (lc.layers || []).filter((x) => String(x.id) !== String(L.id)); _ambSyncModsSoon(E); } catch (e) {} };
    c.cfg.layers = ls.filter((x) => x !== L);
    if (c.meta.breaks) delete c.meta.breaks[L.id];
    if (c.meta.fillId != null && String(c.meta.fillId) === String(L.id)) { delete c.meta.fillId; c.meta.var = Object.assign({}, c.meta.var, { fills: 'off' }); }
    delete brk.resting[L.id];
    if (playing) { setGate(L, false, 0.15); setTimeout(() => { if (playing && cur === c) liveOut(); }, 200); }   // fade, then out
    selId = (c.cfg.layers[Math.min(idx, c.cfg.layers.length - 1)] || {}).id;
    keepSaved(); paint();
    toast('Removed ' + L.name, 'Undo', () => {
      if (cur !== c || c.cfg.layers.includes(L)) return;
      c.cfg.layers.splice(Math.min(idx, c.cfg.layers.length), 0, L);
      if (brkWas) c.meta.breaks = Object.assign({}, c.meta.breaks, { [L.id]: brkWas });
      if (playing) {
        try { const lc = E.getCfg(); if (!(lc.layers || []).some((x) => String(x.id) === String(L.id))) lc.layers.splice(Math.min(idx, lc.layers.length), 0, clone(L)); _ambSyncModsSoon(E); } catch (e) {}
        setTimeout(() => syncGates(0.05), 300);   // its gate was closed on the way out
      }
      selId = L.id; keepSaved(); paint();
    });
  }

  function paintTime() {
    const el = $('ls-time');
    if (loadingPlay) { el.textContent = 'loading sounds…'; return; }
    if (!playing || !cur) { el.textContent = ''; return; }
    if (stopping) $('ls-play').innerHTML = stopLabel();
    const fn = formNow();
    el.textContent = '▶ ' + fmtTime(passSec()) + (hasEnd() ? ' / ' + fmtTime(cur.meta.durSec) : '') + (fn ? ' · ' + fn.label : '');
    document.querySelectorAll('#ls-form-strip .fo').forEach((x) => x.classList.toggle('fo-now', !!fn && +x.dataset.o === fn.occ));
  }
  function stopLabel() {
    const left = Math.max(0, Math.ceil(stopping.at - Tone.now()));
    return '<span class="ic">■ </span>' + (stopping.mode === 'fade' ? 'Fading' : 'Finishing') + ' ' + fmtTime(left);
  }
  // the form as a strip of pills under the name — the one playing fills in (see paintTime)
  function paintFormStrip() {
    const el = $('ls-form-strip'), f = cur && !cur.comp && cur.meta.form;
    const multi = !!(f && f.order && f.order.length > 1 && f.lens);
    el.hidden = !multi; if (!multi) { el.innerHTML = ''; return; }
    el.innerHTML = '<span class="fs-l">Form</span>' + f.order.split('').map((L, i) => '<span class="fo" style="--fc:var(--ch' + L + ')" data-o="' + i + '">' + L + ((f.plays[L] || 1) > 1 ? '<small>×' + f.plays[L] + '</small>' : '') + '</span>').join('');
  }
  // WHICH PART IS PLAYING: the form's section (and which time round, when it repeats),
  // read off Bloom's chord clock; a composite's part, off the area sequence
  function formNow() {
    if (!playing || !cur) return null;
    if (cur.comp) { const lf = curLeaves[E._playIdx]; return lf ? { label: lf.tag, occ: -1 } : null; }
    const f = cur.meta.form; if (!f || !f.lens || !f.order || f.order.length < 2) return null;
    const occs = f.order.split('').map((L) => ({ L, n: f.lens[L] || 0, k: f.plays[L] || 1 }));
    const total = occs.reduce((t, o) => t + o.n * o.k, 0); if (!total) return null;
    let step; try { step = _ambProgStepAt(E, Tone.now()); } catch (e) { return null; }
    let slot = ((step % total) + total) % total;
    for (let i = 0; i < occs.length; i++) {
      const o = occs[i], len = o.n * o.k;
      if (slot < len) return { occ: i, label: o.L + (o.k > 1 ? ' (' + (Math.floor(slot / Math.max(1, o.n)) + 1) + '/' + o.k + ')' : '') };
      slot -= len;
    }
    return null;
  }
  function paintBank() {
    const host = $('ls-bank');
    $('ls-count').textContent = bank.length ? bank.length + (bank.length === 1 ? ' Piece' : ' Pieces') : '';
    if (!bank.length) { host.innerHTML = '<div class="hint bank-empty">Your Pieces show up here — press ＋ Save to keep what you generate.</div>'; return; }
    const canDrive = !!(window.APP_CONFIG && window.APP_CONFIG.clientId);
    // families together: each family where its newest member sits, versions in order
    const fams = [], byFam = {};
    bank.forEach((b) => { const f = famOf(b); if (!byFam[f]) { byFam[f] = []; fams.push(f); } byFam[f].push(b); });
    const ordered = [].concat(...fams.map((f) => byFam[f].slice().sort((x, y) => verOf(x) - verOf(y))));
    host.innerHTML = ordered.map((b) => {
      const on = cur && cur.id === b.id;
      const busy = exporting && exporting.id === b.id;
      if (b.comp) syncCompMeta(b);
      const d = degreeOf(b.comp, rootPath(b));
      const vPill = famSize(famOf(b)) > 1 ? '<span class="ver-pill">v' + verOf(b) + '</span>' : '';
      const edited = on && cur.dirty;
      return '<div class="item' + (on ? ' on' : '') + (d ? ' deg' : '') + (verOf(b) > 1 ? ' ver' : '') + '" data-id="' + esc(b.id) + '"' + (d ? ' style="--degc:' + degColor(d) + '"' : '') + '>' +
        '<button type="button" class="item-main" data-a="pick">' +
          '<span class="item-name">' + esc(b.name) + vPill + degPill(d) + '</span>' +
          '<span class="item-meta' + (busy ? ' busy' : '') + '" data-meta>' + (edited ? '<span class="dirty-tag">● edited · </span>' : '') + esc(busy ? exporting.label : metaLine(b.meta)) + '</span>' +
        '</button><span class="item-acts">' +
        (compOpen() ? '<button type="button" class="btn sq" data-a="add" title="Add to the composite" aria-label="Add to the composite">＋</button>' : '') +
        (d ? '<button type="button" class="btn sq" data-a="tree" title="Inspect — its unit Pieces and how they are joined" aria-label="Inspect ' + esc(b.name) + '">🔎</button>' : '') +
        (canDrive ? '<button type="button" class="btn sq" data-a="drive" title="Export to Google Drive (bloops/exports)" aria-label="Export to Google Drive"' + (exporting && !busy ? ' disabled' : '') + '>' + (busy ? '✕' : '⇪') + '</button>' : '') +
        '<button type="button" class="btn sq" data-a="ver" title="Make a new version to edit — this one stays as it is" aria-label="New version of ' + esc(b.name) + '">⧉</button>' +
        '<button type="button" class="btn sq" data-a="del" title="Delete" aria-label="Delete"' + (busy ? ' disabled' : '') + '>🗑</button></span>' +
      '</div>';
    }).join('');
  }

  let toastTimer = null;
  function toast(msg, actLabel, act) {
    const t = $('ls-toast'), b = $('ls-toast-act');
    $('ls-toast-msg').textContent = msg;
    b.hidden = !actLabel; b.textContent = actLabel || ''; b.onclick = act ? () => { act(); t.classList.remove('on'); } : null;
    t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), actLabel ? 6000 : 3000);
  }

  function onGenerate() {
    try { if (typeof Tone !== 'undefined' && Tone.start) Tone.start(); } catch (e) {}   // a tap — unlock audio while we have one
    if (!E || exporting) return;
    if (loadingPlay) { loadingPlay.cancelled = true; loadingPlay = null; }
    flushSave();
    if (!confirmDiscard('generate')) return;
    const wasPlaying = playing;
    if (playing) stop();
    const mode = $('ls-mode').value, length = $('ls-length').value;
    let p;
    const src = (cur && cur.cfg && !cur.comp) ? clone(cur.cfg) : null;
    const keep = { prog: keepOpt.prog && !!src, layers: keepOpt.layers && !!src, src, meta: cur && cur.meta, form: formOpt };
    try { p = generate(mode, length, keep, $('ls-palette').value, $('ls-rests').value); }
    catch (e) { console.error('[lessen] generate failed', e); toast('Could not generate — ' + ((e && e.message) || e)); return; }
    let name = '';
    try { if (typeof _ambRandomTrackName === 'function') name = _ambRandomTrackName(); } catch (e) {}
    // `orig`: the piece as Generate made it — what ↺ Restore returns to
    cur = { cfg: p.cfg, meta: p.meta, id: null, name: name || 'Untitled', orig: { cfg: clone(p.cfg), meta: clone(p.meta) } };
    if (autosaveOn) commitSave(cur.name, true);   // every generated piece is kept (autosave)
    warmPiece(cur);
    if (wasPlaying) play(); else paint();
  }
  // ── ⚙ CONFIG — Generate's settings, folded under one button ──────────────
  function storeForm() { try { localStorage.setItem('lessen.form', JSON.stringify(formOpt)); } catch (e) {} }
  // ── LINE-UP (user, 2026-12-30: "choose number of layers and what sound each layer should be;
  // WHAT is actually played … is what is generated"). Config ▸ Sound ▸ Layers: Auto (the
  // style decides, as before) or Manual — how many, and a sound for each (a drum kit, a
  // sampled instrument, or Any). Generate gives each sound the part its sound suits:
  //   kit → the beat · a bass → the bass · keys / pads / strings / voices → the CHORDS
  //   (one is always given them, with two layers or more) · flutes, horns, leads, solo
  //   strings → the melody, then a second line · plucked and mallets → an arp, a pulse ·
  //   Any → the style's own roles that are still free.
  const LU_OUT = /^(sounds\/|fretnoise|breathnoise|seashore|bird|phone|helicopter|applause|gunshot|agogo|woodblock|taikodrum|melodictom|synthdrum|revcymbal|timpani|grain|orchhit|tinklebell)/;
  const LU_GROUPS = [
    ['Bass', /^(bass|contrabass|tuba|leadbass)/], ['Keys', /piano|rhodes|epiano|clavinet|harpsichord|organ|accordion|tangoaccord|harmonium|celesta|musicbox|honkytonk/],
    ['Guitars & plucked', /guit|harp|koto|banjo|sitar|shamisen|dulcimer|kalimba/], ['Mallets', /marimba|vibraphone|vibes|xylophone|glockenspiel|tubular|steeldrums/],
    ['Strings', /violin|viola|cello|fiddle|strens|synstr|tremolostr|pizzstr/],
    ['Brass & winds', /sax|trumpet|trombone|frenchhorn|brass|flute|piccolo|recorder|panflute|clarinet|oboe|enghorn|bassoon|shakuhachi|ocarina|whistle|harmonica|bagpipe|shanai|blownbottle/],
    ['Voices', /choir|voiceoohs|leadvoice/], ['Synths & pads', /./]];
  function luSounds() {
    const groups = LU_GROUPS.map(([g]) => [g, []]), kits = [], loops = [];
    try {
      sampleSamplers.forEach((m, id) => {
        if (!m) return;
        if (m.drumKit) { kits.push(['kit:' + id, m.name || id]); return; }
        if (m.kind === 'loop') { loops.push(['loop:' + id, (m.name || id) + (Number.isFinite(m.bpm) && m.bpm ? ' · ' + m.bpm + ' bpm' : ' · free')]); return; }   // ◐ a recording, played whole
        if (LU_OUT.test(id)) return;
        const gi = LU_GROUPS.findIndex(([, rx]) => rx.test(id));
        groups[gi][1].push(['s:' + id, m.name || id]);
      });
    } catch (e) {}
    return [['Drums', kits], ['Loops', loops]].concat(groups).filter(([, l]) => l.length);
  }
  function luClass(sound) {
    if (!sound) return 'any';
    if (/^kit:/.test(sound)) return 'kit';
    if (/^loop:/.test(sound)) return 'loop';
    const id = sound.slice(2), g = (LU_GROUPS.find(([, rx]) => rx.test(id)) || ['Synths & pads'])[0];
    if (g === 'Synths & pads') return /pad|fx|swell|atmos|halo|sweep|warm|choir/.test(id) ? 'pad' : 'lead';
    return { 'Bass': 'bass', 'Keys': 'keys', 'Guitars & plucked': 'pluck', 'Mallets': 'mallet', 'Strings': 'string', 'Brass & winds': 'lead', 'Voices': 'pad' }[g];
  }
  function lineupRoles(plan, mode) {
    const n = Math.max(1, Math.min(LU_MAX, luOpt.n | 0)), sounds = [...Array(n)].map((_, i) => luOpt.slots[i] || '');
    const cls = sounds.map(luClass), roles = new Array(n).fill(null);
    const free = (i) => roles[i] == null, has = (r) => roles.includes(r);
    cls.forEach((c, i) => { if (c === 'kit') roles[i] = 'beat'; else if (c === 'loop') roles[i] = 'loop'; else if (c === 'bass') roles[i] = has('bass') ? 'line' : 'bass'; });
    if (n === 1 && cls[0] === 'keys') roles[0] = 'piano';   // one keyboard alone: chords and a line, one player
    // the harmony: with two layers or more, one sound is always given the chords
    // (a lead sound — a sax, a flute — never takes the chords: it is a tune. Sax, bass and drums is a
    // whole band; the bass carries the harmony, and an Any slot can still be given the chords below.)
    if (n >= 2 && !roles.some((r) => r === 'chords' || r === 'piano')) {
      const pref = ['keys', 'pad', 'string', 'pluck', 'mallet', 'voice'];
      for (const c of pref) { const i = cls.findIndex((x, j) => x === c && free(j)); if (i >= 0) { roles[i] = 'chords'; break; } }
    }
    cls.forEach((c, i) => {
      if (!free(i)) return;
      if (c === 'lead' || c === 'string') roles[i] = has('melody') ? 'line' : 'melody';
      else if (c === 'pluck' || c === 'mallet') roles[i] = has('arp') ? 'pulse' : 'arp';
      else if (c === 'pad') roles[i] = mode === 'ambient' ? (has('drone') ? 'ambience' : 'drone') : (has('ambience') ? 'drone' : 'ambience');
      else if (c === 'keys') roles[i] = has('arp') ? 'pulse' : 'arp';
    });
    // Any: the style's own roles still free, in its order, then whatever a band lacks
    const want = (roles.some((r) => r === 'chords' || r === 'piano') || n < 2 ? [] : ['chords']).concat(plan.styles || [], ['beat', 'bass', 'chords', 'melody', 'arp', 'line', 'pulse']);
    roles.forEach((r, i) => { if (r) return; const k = want.find((x) => !has(x) && STYLE[x]); roles[i] = k || 'melody'; });
    return { roles, sounds };
  }
  function storeLu() { try { localStorage.setItem('lessen.lineup', JSON.stringify(luOpt)); } catch (e) {} }
  function paintLineup() {
    $('ls-lu-mode').innerHTML = segHtml([['auto', 'Auto'], ['manual', 'Manual']], luOpt.on ? 'manual' : 'auto', 'lum');
    $('ls-lu-n').hidden = !luOpt.on;
    $('ls-lu-n').innerHTML = segHtml([1, 2, 3, 4, 5, 6].map((v) => [String(v), String(v)]), String(luOpt.n | 0), 'lun');
    $('ls-lu-hint').textContent = luOpt.on ? 'your sounds — Generate decides what each one plays (the beat, the bass, the chords, a tune), in the style above'
      : 'the style chooses the layers and their sounds';
    const list = $('ls-lu-list'); list.hidden = !luOpt.on; if (!luOpt.on) return;
    if (list.contains(document.activeElement)) return;   // not rebuilt under an open picker
    const groups = luSounds(), n = Math.max(1, Math.min(LU_MAX, luOpt.n | 0));
    list.innerHTML = [...Array(n)].map((_, i) => {
      const v = luOpt.slots[i] || '';
      return '<div class="lu-row"><span>Layer ' + (i + 1) + '</span><select class="sel" data-lus="' + i + '" aria-label="Layer ' + (i + 1) + ' sound">' +
        '<option value=""' + (v ? '' : ' selected') + '>Any — the style decides</option>' +
        groups.map(([g, l]) => '<optgroup label="' + esc(g) + '">' + l.map(([id, lab]) => '<option value="' + esc(id) + '"' + (id === v ? ' selected' : '') + '>' + esc(lab) + '</option>').join('') + '</optgroup>').join('') +
        '</select></div>';
    }).join('');
  }
  function paintCfg() {
    const open = !$('ls-cfg').hidden;
    $('ls-cfg-tog').setAttribute('aria-expanded', String(open));
    const sel = (id) => { const o = $(id).selectedOptions[0]; return o ? o.textContent : ''; };
    $('ls-cfg-sum').textContent = [sel('ls-mode'), $('ls-palette').value === 'auto' ? '' : sel('ls-palette'), sel('ls-length').replace(/ \(.*\)/, ''),
      formOpt.n ? (resolveForm(formOpt, 'band', 'song').order) : 'auto changes', luOpt.on ? (luOpt.n | 0) + ' layers' : ''].filter(Boolean).join(' · ');
    paintForm();
    paintLineup();
  }
  // THE OPEN PIECE'S CHANGES, as Config would write them: per section, chord names with
  // their lengths (`Dm7:2 G7:2 C:4`) — shown greyed in the boxes, and copied in for real
  // by ⇩ Use this piece's changes (a filled box is used as written, so they are never
  // put there by themselves: the next Generate would replay them)
  function pieceChanges() {
    if (!cur || !cur.cfg || cur.comp) return null;
    const f = cur.meta.form, unit = cur.cfg.barsPerChord || 2;
    const secs = (f && f.secs) ? f.secs : { A: (cur.cfg.prog && cur.cfg.prog.chords) || [] };
    const order = (f && f.secs && f.order) ? f.order : 'A', plays = (f && f.secs && f.plays) ? f.plays : { A: 1 };
    const txt = {}; Object.keys(secs).forEach((L) => { txt[L] = secs[L].map((c) => tokenOf(Object.assign({}, c, { bars: c.bars > 0 ? c.bars : unit }))).join(' '); });
    return { order, plays, txt, letters: Object.keys(secs).sort() };
  }
  // ── PROGRESSION LIBRARY — Config ▸ Changes ▸ Progression ▾ (user, 2026-12-27) ─────
  // Written in numerals, so each one lands in the piece's own key. A length (`:n` bars)
  // only where the form needs it (the blues); the rest take Default length.
  const PROG_LIB = [
    ['Pop & rock', [['Axis — I V vi IV', 'I V vi IV'], ['Fifties — I vi IV V', 'I vi IV V'], ['Sensitive — vi IV I V', 'vi IV I V'],
      ['Canon — I V vi iii IV I IV V', 'I V vi iii IV I IV V'], ['Mixolydian — I ♭VII IV I', 'I bVII IV I'], ['Anthem — IV I V vi', 'IV I V vi']]],
    ['Minor & modal', [['Andalusian — i ♭VII ♭VI V', 'i bVII bVI V'], ['Aeolian — i ♭VI ♭III ♭VII', 'i bVI bIII bVII'], ['Dorian vamp — i IV', 'i7 IV7'],
      ['Two-chord — i iv', 'i7 iv7'], ['Lydian float — I II', 'Imaj7 II'], ['Plagal — I IV', 'Imaj7 IVmaj7']]],
    ['Jazz', [['ii–V–I', 'ii7 V7 Imaj7 Imaj7'], ['Turnaround — I vi ii V', 'Imaj7 vi7 ii7 V7'], ['Minor ii–V–i', 'iiø7 V7 i7 i7'],
      ['Rhythm changes (A)', 'Imaj7 vi7 ii7 V7 iii7 vi7 ii7 V7'], ['Cycle of fifths', 'ii7 V7 Imaj7 IVmaj7 viiø7 III7 vi7 vi7'], ['Backdoor — iv ♭VII I', 'ii7 iv7 bVII7 Imaj7']]],
    ['Soul & lo-fi', [['Neo-soul — IV iii ii I', 'IVmaj7 iii7 ii7 Imaj7'], ['Lo-fi — ii V iii vi', 'ii7 V7 iii7 vi7'], ['Royal road — IV V iii vi', 'IVmaj7 V7 iii7 vi7'],
      ['Gospel — I iii IV iv', 'Imaj7 iii7 IVmaj7 iv7']]],
    ['Blues', [['12-bar blues', 'I7:1 I7:1 I7:1 I7:1 IV7:1 IV7:1 I7:1 I7:1 V7:1 IV7:1 I7:1 V7:1'],
      ['Quick-change blues', 'I7:1 IV7:1 I7:1 I7:1 IV7:1 IV7:1 I7:1 I7:1 V7:1 IV7:1 I7:1 V7:1'],
      ['Minor blues', 'i7:1 i7:1 i7:1 i7:1 iv7:1 iv7:1 i7:1 i7:1 bVI7:1 V7:1 i7:1 V7:1']]],
  ];
  function progSelectHtml(L) {
    return '<select class="sel" data-fp="' + L + '" aria-label="Select a progression for ' + L + '"><option value="">Select progression…</option>' +
      PROG_LIB.map(([g, list]) => '<optgroup label="' + esc(g) + '">' + list.map(([lab, txt]) => '<option value="' + esc(txt) + '">' + esc(lab) + '</option>').join('') + '</optgroup>').join('') + '</select>';
  }
  // ── THE CHORD BUILDER (one dialog for Config's chips and Advanced ▸ Chords' 🎹) ──
  const kbOpen = {};   // section letter → its text line is showing (⌨)
  function chipsHtml(text, mirror) {
    const p = parseChanges(text);
    return p.chords.map((c, i) => '<button type="button" class="cb-chip' + (mirror ? ' mirror' : '') + '" data-cbi="' + i + '" title="Edit this chord">' + esc(c.deg != null ? c.name : uiName(c)) +
      (c.bars ? '<small>' + fmtLen(c.bars) + '</small>' : '') + '</button>').join('') +
      '<button type="button" class="cb-chip add" data-cbi="-1" title="Add a chord">＋</button>' +
      '<button type="button" class="cb-chip kb" data-cbk="1" title="Type the chords instead">⌨</button>';
  }
  const cb = { root: 0, iv: [0, 4, 7], bars: 2, keys: new Set(), onSave: null, onDelete: null };
  function openChordBuilder(o) {
    cb.root = o.chord ? ((o.chord.root % 12) + 12) % 12 : 0;
    cb.iv = o.chord ? ivKey(o.chord.intervals).split(',').map(Number) : [0, 4, 7];
    cb.bars = o.chord && o.chord.bars > 0 ? o.chord.bars : (o.bars || 0);
    cb.keys = new Set(cb.iv.map((x) => cb.root + x));
    cb.onSave = o.onSave; cb.onDelete = o.onDelete || null;
    $('ls-cb-title').textContent = o.title || 'Chord';
    $('ls-cb-del').hidden = !cb.onDelete;
    paintCB();
    const d = $('ls-cb'); if (typeof d.showModal === 'function') d.showModal();
  }
  function cbChord() { return { root: cb.root, intervals: cb.iv.slice(), bars: cb.bars }; }
  function paintCB() {
    const c = cbChord(), t = typeOf(c.intervals);
    $('ls-cb-name').textContent = uiName(c) + (cb.bars ? ' · ' + fmtLen(cb.bars) + (cb.bars === 1 || cb.bars === 0.5 ? ' bar' : ' bars') : ' · default length');
    $('ls-cb-roots').innerHTML = NAME_UI.map((n, i) => '<button type="button" class="' + (i === cb.root ? 'sel' : '') + '" data-cbr="' + i + '">' + n + '</button>').join('');
    $('ls-cb-types').innerHTML = CB_TYPES.map(([suf, lab]) => '<button type="button" class="' + (suf === t ? 'sel' : '') + '" data-cbt="' + esc(suf) + '">' + lab + '</button>').join('');
    // two octaves from C: the white keys in a row, the black keys laid over them
    const WHITE = [0, 2, 4, 5, 7, 9, 11], BLACK = { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 };
    let html = '', wi = 0; const wTotal = 14;
    for (let o = 0; o < 24; o++) {
      const pc = o % 12, on = cb.keys.has(o) ? ' on' : '', root = (o === Math.min(...cb.keys)) ? ' root' : '';
      if (WHITE.includes(pc)) { html += '<div class="wk' + on + root + '" data-cbk2="' + o + '">' + (pc === 0 ? 'C' + (3 + Math.floor(o / 12)) : '') + '</div>'; wi++; }
    }
    for (let o = 0; o < 24; o++) {
      const pc = o % 12; if (!(pc in BLACK)) continue;
      const left = ((Math.floor(o / 12) * 7 + BLACK[pc] + 1) / wTotal) * 100;
      html += '<div class="bk' + (cb.keys.has(o) ? ' on' : '') + ((o === Math.min(...cb.keys)) ? ' root' : '') + '" data-cbk2="' + o + '" style="left:calc(' + left + '% - ' + (100 / wTotal / 3) + '%);width:' + (100 / wTotal / 1.5) + '%"></div>';
    }
    $('ls-cb-piano').innerHTML = html;
    $('ls-cb-len').innerHTML = [[0, 'Default'], [0.5, '½'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [6, '6'], [8, '8']].map(([v, lab]) =>
      '<button type="button" class="' + (v === cb.bars ? 'sel' : '') + '" data-cbb="' + v + '">' + lab + '</button>').join('');
  }
  function hearCB() {
    try { if (Tone.start) Tone.start(); } catch (e) {}
    const at = Tone.now() + 0.05;
    [...cb.keys].sort((a, b) => a - b).forEach((o, i) => {
      const f = 440 * Math.pow(2, (48 + o - 69) / 12);
      try { playNote(f, { type: 'triangle', volume: 55 }, 1200, at + i * 0.04); } catch (e) {}
    });
  }
  function onCBClick(ev) {
    const r = ev.target.closest('[data-cbr]'), t = ev.target.closest('[data-cbt]'), k = ev.target.closest('[data-cbk2]'), b = ev.target.closest('[data-cbb]');
    if (r) { cb.root = +r.dataset.cbr; cb.keys = new Set(cb.iv.map((x) => cb.root + x)); }
    else if (t) { cb.iv = ivKey((QUAL_IV.find((q) => q[0] === t.dataset.cbt) || [0, [0, 4, 7]])[1]).split(',').map(Number); cb.keys = new Set(cb.iv.map((x) => cb.root + x)); }
    else if (k) {   // a key: in or out of the chord; the lowest note is the root
      const o = +k.dataset.cbk2;
      if (cb.keys.has(o)) { if (cb.keys.size > 1) cb.keys.delete(o); } else cb.keys.add(o);
      const lo = Math.min(...cb.keys);
      cb.root = lo % 12; cb.iv = [...new Set([...cb.keys].map((x) => (x - lo) % 12))].sort((a, b2) => a - b2);
    } else if (b) cb.bars = +b.dataset.cbb;
    else return;
    paintCB();
    if (r || t || k) hearCB();
  }
  // a section card's chips: edit one, add one, or show the text line
  function onChipClick(ev) {
    const chip = ev.target.closest('.cb-chip'), box = ev.target.closest('[data-cbl]'); if (!chip || !box) return;
    const L = box.dataset.cbl;
    if (chip.dataset.cbk) { kbOpen[L] = !kbOpen[L]; $('ls-form-plays').dataset.n = ''; paintForm(); return; }
    const pc = pieceChanges(), text = (formOpt.chords || {})[L] || (pc && pc.txt[L]) || '';
    const toks = String(text).trim().split(/\s+/).filter(Boolean), i = +chip.dataset.cbi;
    const parsed = parseChanges(text).chords, k = cur && cur.cfg ? keyOf(cur.cfg) : { kr: 0, iv: [0, 2, 4, 5, 7, 9, 11] };
    const chord = i >= 0 && parsed[i] ? writtenChords({ chords: [parsed[i]] }, k)[0] : null;
    const write = (arr) => { formOpt.chords = Object.assign({}, formOpt.chords, { [L]: arr.join(' ') }); if (!arr.length) delete formOpt.chords[L]; storeForm(); $('ls-form-plays').dataset.n = ''; paintForm(); };
    openChordBuilder({ chord, title: (i >= 0 ? 'Chord ' + (i + 1) : 'New chord') + ' of ' + L, bars: 2,
      onSave: (c) => { const arr = toks.slice(); if (i >= 0) arr[i] = tokenOf(c); else arr.push(tokenOf(c)); write(arr); },
      onDelete: i >= 0 ? () => { const arr = toks.slice(); arr.splice(i, 1); write(arr); } : null });
  }
  function fillFromPiece() {
    const pc = pieceChanges(); if (!pc) return;
    const was = clone(formOpt), m = cur.meta;
    Object.keys(formOpt).forEach((k) => { delete formOpt[k]; });
    Object.assign(formOpt, { n: Math.min(4, pc.letters.length), order: pc.order, plays: clone(pc.plays), chords: clone(pc.txt) });
    storeForm();
    const prev = { mode: $('ls-mode').value, palette: $('ls-palette').value, length: $('ls-length').value };
    if (m.mode && $('ls-mode').querySelector('option[value="' + m.mode + '"]')) $('ls-mode').value = m.mode;
    if (m.palette && $('ls-palette').querySelector('option[value="' + m.palette + '"]')) $('ls-palette').value = m.palette;
    if (m.length && $('ls-length').querySelector('option[value="' + m.length + '"]')) $('ls-length').value = m.length;
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ mode: $('ls-mode').value, length: $('ls-length').value, palette: $('ls-palette').value, rests: $('ls-rests').value })); } catch (e) {}
    $('ls-form-plays').dataset.n = ''; paintCfg();
    toast('Config now holds “' + (cur.name || 'this piece') + '”’s changes — Generate keeps them; clear a line to let it write that one', 'Undo', () => {
      Object.keys(formOpt).forEach((k) => { delete formOpt[k]; }); Object.assign(formOpt, was); storeForm();
      $('ls-mode').value = prev.mode; $('ls-palette').value = prev.palette; $('ls-length').value = prev.length;
      $('ls-form-plays').dataset.n = ''; paintCfg();
    });
  }
  function paintForm() {
    const n = formOpt.n | 0;
    const pc = pieceChanges();
    $('ls-form-fill-row').hidden = !pc;
    if (pc) $('ls-form-this').textContent = '“' + (cur.name || 'This piece') + '” plays ' + pc.order.split('').join(' ') + (pc.letters.length > 1 ? ' — its chords are in the cards below' : '');
    // two settings: AUTO / MANUAL, and — in Manual — HOW MANY (remembered as `count` while in Auto)
    $('ls-form-mode').innerHTML = [['auto', 'Auto'], ['manual', 'Manual']].map(([id, lab]) => {
      const on = (id === 'manual') === !!n;
      return '<button type="button" class="' + (on ? 'sel' : '') + '" data-fm="' + id + '" role="radio" aria-checked="' + on + '">' + lab + '</button>';
    }).join('');
    $('ls-form-n-row').hidden = !n;
    $('ls-form-n').innerHTML = [1, 2, 3, 4].map((v) =>
      '<button type="button" class="' + (v === n ? 'sel' : '') + '" data-fn="' + v + '" role="radio" aria-checked="' + (v === n) + '">' + v + '</button>').join('');
    $('ls-form-body').hidden = !n;
    const loop = $('ls-length').value === 'loop', kept = keepOpt.prog;
    if (!n) {
      $('ls-form-hint').textContent = kept ? 'Keep chords is on — the current changes are kept'
        : loop ? 'a Short loop plays one progression' : 'chosen for you — one progression, or a few in a form like A A B A';
      return;
    }
    const f = resolveForm(formOpt, 'band', 'song');
    if (document.activeElement !== $('ls-form-order')) $('ls-form-order').value = f.order;
    $('ls-form-presets').innerHTML = '<span class="fp-l">common:</span>' + FORM_PRESETS[n].map((o) => '<button type="button" class="btn' + (o === f.order ? ' sel' : '') + '" data-fo="' + o + '" title="Play the changes in the order ' + o.split('').join(' ') + '">' +
      o.split('').map((L) => '<b style="--fc:var(--ch' + L + ')">' + L + '</b>').join(' ') + '</button>').join('');
    const letters = 'ABCD'.slice(0, n).split('');
    const ch = formOpt.chords || {};
    // (not rebuilt while a chord line is being typed in — it would lose the cursor)
    if ($('ls-form-plays').dataset.n !== String(n) + '|' + (cur ? cur.id || cur.name : '') || !$('ls-form-plays').contains(document.activeElement)) {
      $('ls-form-plays').dataset.n = String(n) + '|' + (cur ? cur.id || cur.name : '');
      // a line holds YOUR chords (`formOpt.chords[L]`, used as written) or MIRRORS the open
      // piece's (Generate writes new ones there, and the line then shows those)
      $('ls-form-plays').innerHTML = letters.map((L) => {
        const yours = ch[L] != null && String(ch[L]).trim() !== '', mirror = pc && pc.txt[L] ? pc.txt[L] : '';
        const val = yours ? ch[L] : mirror;
        return '<div class="fsec" style="--fc:var(--ch' + L + ')"><div class="fsec-h"><b>' + L + '</b><span>' +
        (f.order.includes(L) ? 'plays ' + f.order.split('').filter((x) => x === L).length + '× in ' + f.order.split('').join(' ') : 'not in the order yet') + '</span>' +
        (yours ? '<em class="fsec-own">✎ yours</em><button type="button" class="fsec-back" data-fback="' + L + '" title="Let Generate write these changes again">↺</button>' : '') + '</div>' +
        '<div class="ctl"><label>Progression</label>' + progSelectHtml(L) + '</div>' +
        '<div class="ctl"><label for="ls-fc-' + L + '">Chords</label>' +
        '<div class="cb-chips" data-cbl="' + L + '">' + chipsHtml(val, !yours) + '</div>' +
        '<input class="txt form-chords' + (yours ? '' : ' mirror') + (kbOpen[L] ? '' : ' kb-hidden') + '" id="ls-fc-' + L + '" data-fc="' + L + '" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Generate writes them — or e.g. Dm7:2 G7:2 C:4 (b = flat, # = sharp)" value="' + esc(val) + '">' +
        '<div class="ctl-hint" data-fch="' + L + '">' + esc(yours ? changesReadback(val) : (mirror ? 'this piece’s — Generate writes new ones; edit to keep your own' : 'Generate writes these changes')) + '</div></div>' +
        '<div class="ctl"><label>Plays</label><select class="sel" data-fl="' + L + '" aria-label="' + L + ' plays">' +
        [1, 2, 3, 4].map((k) => '<option value="' + k + '"' + (k === ((formOpt.plays || {})[L] || 1) ? ' selected' : '') + '>' + (k === 1 ? 'once' : k + ' times round') + ' each time</option>').join('') + '</select></div></div>';
      }).join('');
    }
    let unrolled = []; f.order.split('').forEach((L) => { for (let k = 0; k < (f.plays[L] || 1); k++) unrolled.push(L); });
    $('ls-form-hint').textContent = kept ? 'Keep chords is on — the current changes are kept'
      : loop ? 'a Short loop plays one progression — this applies to Endless and Song'
      : n + (n === 1 ? ' progression' : ' progressions') + ', played ' + unrolled.join(' ') + (letters.some((L) => !f.order.includes(L)) ? ' (' + letters.filter((L) => !f.order.includes(L)).join(', ') + ' not in the order)' : '');
  }
  // the waiting button says how many of the piece's sounds are in
  function paintLoading() {
    const lp = loadingPlay; if (!lp) return;
    const ready = lp.ids.filter(sampleReady).length;
    $('ls-play').innerHTML = 'Loading sounds ' + ready + '/' + lp.ids.length + '…';
    $('ls-play').title = 'Tap again to start now — the rest come in as they arrive';
  }
  function onPlay() {
    // UNLOCK AUDIO INSIDE THE TAP: the music may start later (after the sounds
    // load), and Safari / iOS only let a context start within a user gesture
    try { if (typeof Tone !== 'undefined' && Tone.start) Tone.start(); } catch (e) {}
    if (loadingPlay) {   // a second press: start now, without the sounds still loading
      const lp = loadingPlay; lp.cancelled = true; loadingPlay = null;
      play(Object.assign({}, lp.opts, { ready: true })); return;
    }
    if (stopping) { stop(); return; }   // a second press while it winds down: stop now
    if (playing) requestStop(); else play();
  }
  // ── WHAT STOP DOES (⚙ Config ▸ Stop, `lessen.stop` {mode, fade}) ─────────────
  //   now    — stops at once (the old behaviour)
  //   fade   — fades out over `fade` seconds from the press, then stops
  //   finish — plays on to the END OF THE CURRENT CHANGES (this pass of the
  //            section — where its Ending resolves; a composite: the end of the
  //            part playing), lets the arrival ring for a bar, then stops
  // While it winds down the button counts it out; a second press stops now.
  let stopPref = { mode: 'now', fade: 6 };
  try { Object.assign(stopPref, JSON.parse(localStorage.getItem('lessen.stop') || '{}')); } catch (e) {}
  function requestStop() {
    if (!playing || stopping) return;
    const now = Tone.now(), mode = exporting ? 'now' : stopPref.mode;
    if (mode === 'fade') {
      const d = Math.max(1, Math.min(30, stopPref.fade | 0 || 6));
      try { masterFadeOut(d); } catch (e) {}
      stopping = { mode, at: now + d, timer: setTimeout(() => stop(), d * 1000 + 100) };
    } else if (mode === 'finish') {
      const at = finishAt(now), ring = Math.max(1.5, barGrid().barSec);
      if (!Number.isFinite(at)) { stop(); return; }
      const lead = Math.max(0, (at - now) * 1000);
      stopping = { mode, at: at + ring, timer: setTimeout(() => {
        if (!stopping) return;
        try { masterFadeOut(ring); } catch (e) {}
        stopping.timer = setTimeout(() => stop(), ring * 1000 + 100);
      }, lead) };
    } else { stop(); return; }
    paint();
  }
  // when the changes playing now come to their end (Bloom's chord clock is a pure
  // function of time, so it is searched forward, then bisected to the millisecond)
  function finishAt(now) {
    if (cur.comp) {
      const pos = musicPos(); if (pos == null) return now;
      const durs = curLeaves.map(leafSec), tot = durs.reduce((t, x) => t + x, 0); if (!tot) return now;
      let acc = 0, p = pos % tot;
      for (const d of durs) { acc += d; if (acc > p + 0.05) return now + (acc - p); }
      return now + (tot - p);
    }
    let lc; try { lc = E.getCfg(); } catch (e) { return now; }
    const n = ((lc.prog && lc.prog.chords) || []).length; if (!n || typeof _ambProgStepAt !== 'function') return now;
    // the slots where a pass of a section begins
    const starts = new Set([0]), f = cur.meta.form;
    if (f && f.lens && f.order) { let s = 0; f.order.split('').forEach((L) => { for (let k = 0; k < (f.plays[L] || 1); k++) { starts.add(s % n); s += f.lens[L] || 0; } }); }
    const slotAt = (t) => { const st = _ambProgStepAt(E, t); return ((st % n) + n) % n; };
    let t0 = now + 0.05, prev = slotAt(t0);
    for (let t = t0 + 0.1; t < now + 240; t += 0.1) {
      const sl = slotAt(t);
      if (sl !== prev && starts.has(sl)) {
        let a = t - 0.1, b = t;
        for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (slotAt(m) === sl) b = m; else a = m; }
        return b;
      }
      prev = sl;
    }
    return now;
  }
  function paintStopCfg() {
    const m = stopPref.mode;
    $('ls-stop-mode').innerHTML = [['now', 'Now'], ['fade', 'Fade out'], ['finish', 'Finish the changes']].map(([id, lab]) =>
      '<button type="button" class="' + (id === m ? 'sel' : '') + '" data-sm="' + id + '" role="radio" aria-checked="' + (id === m) + '">' + lab + '</button>').join('');
    $('ls-stop-hint').textContent = m === 'now' ? 'Stop stops at once'
      : m === 'fade' ? 'Stop fades the music out over ' + stopPref.fade + ' s — press again to stop at once'
      : 'Stop plays on to the end of the changes playing (their Ending), lets it ring, then stops — press again to stop at once';
    $('ls-stop-fade-row').hidden = m !== 'fade';
    $('ls-stop-fade').value = stopPref.fade; $('ls-stop-fade-val').textContent = stopPref.fade + ' s';
  }

  // ── GENERATE OPTIONS — keep the current piece's chords and/or layers ─────
  function paintKeep() {
    const can = !!(cur && cur.cfg && !cur.comp);
    [['prog', 'ls-keep-prog'], ['layers', 'ls-keep-layers']].forEach(([k, id]) => {
      const b = $(id), on = keepOpt[k] && can;
      b.disabled = !can; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    $('ls-keep-hint').textContent = !can ? (cur && cur.comp ? 'not for composites — Generate makes a new single piece' : 'generate or pick a piece, then keep parts of it')
      : keepOpt.prog && keepOpt.layers ? 'same chords and layers — a fresh take at a new tempo'
      : keepOpt.prog ? 'new layers and tempo over these chords (and key)'
      : keepOpt.layers ? 'these layers over a new key, chords and tempo'
      : 'everything new';
  }
  function toggleKeep(k) {
    setTimeout(paintForm, 0);
    keepOpt[k] = !keepOpt[k];
    try { localStorage.setItem('lessen.keep', JSON.stringify(keepOpt)); } catch (e) {}
    paintKeep();
  }

  // ── VERSIONS ─────────────────────────────────────────────────────────────
  // A Piece's versions share a family (`fam`, the first version's id) and count up
  // (`ver`); a Piece saved before versions existed is its own family, v1.
  function famOf(b) { return b.fam || b.id; }
  function verOf(b) { return b.ver || 1; }
  function famSize(fam) { return bank.filter((x) => famOf(x) === fam).length; }
  function nextVer(fam) { return 1 + Math.max(0, ...bank.filter((x) => famOf(x) === fam).map(verOf)); }
  function workingCopy(b) {
    // a Piece saved before Restore existed returns to its SAVED state instead
    const orig = b.orig ? clone(b.orig) : (b.cfg ? { cfg: clone(b.cfg), meta: clone(b.meta) } : null);
    return { cfg: b.cfg ? clone(b.cfg) : null, comp: b.comp ? clone(b.comp) : null, meta: clone(b.meta), id: b.id, name: b.name, dirty: false, orig };
  }
  function paintSaveBtn() {
    paintAutosave();
    const saved = !!(cur && cur.id && bank.some((b) => b.id === cur.id));
    const btn = $('ls-save'); if (!btn || autosaveOn) return;   // autosave: no Save button
    btn.disabled = !cur || (saved && !cur.dirty);
    btn.innerHTML = !saved ? '<span class="ic">＋ </span>Save' : (cur.dirty ? '<span class="ic">＋ </span>Save…' : '<span class="ic">✓ </span>Saved');
    btn.classList.toggle('primary', saved && !!cur.dirty);
  }
  // unsaved edits are never dropped silently: the first tap warns, a second within 4 s discards
  let discardArm = null;
  function confirmDiscard(what) {
    if (!(cur && cur.dirty && cur.id)) return true;
    if (discardArm && discardArm.what === what && Date.now() - discardArm.at < 4000) { discardArm = null; return true; }
    discardArm = { what, at: Date.now() };
    toast('“' + cur.name + '” has unsaved edits — Save them, or tap again to discard');
    return false;
  }
  function onSave() {
    if (!cur) return;
    const dlg = $('ls-dlg'), inp = $('ls-dlg-name'), b = cur.id ? bank.find((x) => x.id === cur.id) : null;
    const asVersion = !!(b && cur.dirty);
    $('ls-dlg-title').textContent = asVersion ? 'Save your edits to “' + b.name + '”' : 'Name this piece';
    $('ls-dlg-hint').hidden = !asVersion;
    $('ls-dlg-hint').textContent = asVersion ? 'A new version keeps v' + verOf(b) + ' as it was. Updating replaces v' + verOf(b) + '.' : '';
    $('ls-dlg-update').hidden = !asVersion;
    $('ls-dlg-update').textContent = asVersion ? '✓ Update v' + verOf(b) : '';
    $('ls-dlg-ok').textContent = asVersion ? '＋ Save as v' + nextVer(famOf(b)) : 'Save';
    inp.value = cur.name || '';
    if (typeof dlg.showModal === 'function') {
      dlg.showModal();
      setTimeout(() => { inp.focus(); inp.select(); }, 0);
    } else {
      const v = window.prompt('Name this piece', inp.value);
      if (v != null) commitSave(v);
    }
  }
  // new Piece, or (an edited saved Piece) a new VERSION of its family
  // ✎ RENAME — the Piece card's name
  function onRename() {
    if (!cur) return;
    dlgMode = 'rename';
    const dlg = $('ls-dlg'), inp = $('ls-dlg-name');
    $('ls-dlg-title').textContent = 'Rename';
    $('ls-dlg-hint').hidden = true; $('ls-dlg-update').hidden = true;
    $('ls-dlg-ok').textContent = 'Rename';
    inp.value = cur.name || '';
    if (typeof dlg.showModal === 'function') { dlg.showModal(); setTimeout(() => { inp.focus(); inp.select(); }, 0); }
    else { const v = prompt('Rename', inp.value); if (v != null) doRename(v); }
  }
  function doRename(v) {
    v = String(v || '').trim(); if (!v || !cur) return;
    cur.name = v;
    const b = cur.id && bank.find((x) => x.id === cur.id); if (b) { b.name = v; storeBank(); }
    paint();
  }
  // ⧉ NEW VERSION — a copy in the same family (v2, v3 …) that becomes the one being edited
  function newVersionOf(b) {
    flushSave();
    const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const e = Object.assign(clone(b), { id, created: Date.now(), fam: famOf(b), ver: nextVer(famOf(b)) });
    delete e.mod;
    let at = 0; bank.forEach((x, i) => { if (famOf(x) === e.fam) at = i + 1; });
    bank.splice(at, 0, e);
    if (!storeBank()) { bank.splice(bank.indexOf(e), 1); return; }
    const wasPlaying = playing;
    cur = workingCopy(e);
    toast('“' + e.name + '” v' + e.ver + ' — edits go to this version; v' + verOf(b) + ' stays as it was');
    if (wasPlaying) restartIfPlaying(); else paint();
  }
  function commitSave(name, silent) {
    name = String(name || '').trim() || cur.name || 'Untitled';
    const from = (!silent && cur.id && cur.dirty) ? bank.find((x) => x.id === cur.id) : null;
    const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const entry = { id, name, created: Date.now(), meta: clone(cur.meta), cfg: cur.cfg ? clone(cur.cfg) : null };
    if (cur.comp) entry.comp = clone(cur.comp);
    if (cur.orig) entry.orig = clone(cur.orig);   // the generated state travels with every version
    if (from) { entry.fam = famOf(from); entry.ver = nextVer(famOf(from)); }
    // a new version sits right after the newest of its family; a new Piece goes on top
    if (from) { let at = 0; bank.forEach((x, i) => { if (famOf(x) === entry.fam) at = i + 1; }); bank.splice(at, 0, entry); }
    else bank.unshift(entry);
    if (!storeBank()) { bank.splice(bank.indexOf(entry), 1); return; }
    cur.id = id; cur.name = name; cur.dirty = false; cur.gone = false;
    if (!silent) toast(from ? '“' + name + '” v' + entry.ver + ' saved — v' + verOf(from) + ' is kept' : '“' + name + '” added to your Pieces');
    paint();
  }
  // ✓ UPDATE THIS VERSION: write the working copy over the saved version
  function commitUpdate(name) {
    const b = cur && cur.id ? bank.find((x) => x.id === cur.id) : null; if (!b) return;
    b.name = String(name || '').trim() || b.name;
    b.meta = clone(cur.meta); b.cfg = cur.cfg ? clone(cur.cfg) : null;
    if (cur.comp) b.comp = clone(cur.comp); else delete b.comp;
    storeBank();
    cur.name = b.name; cur.dirty = false;
    toast('“' + b.name + '” v' + verOf(b) + ' updated');
    paint();
  }

  function onBankClick(ev) {
    const btn = ev.target.closest('button[data-a]'); if (!btn) return;
    const row = btn.closest('.item'); const id = row && row.dataset.id;
    const b = bank.find((x) => x.id === id); if (!b) return;
    const a = btn.dataset.a;
    if (a === 'pick') {
      if (exporting) return;
      flushSave();
      if (!confirmDiscard('pick:' + b.id)) return;
      cur = workingCopy(b);
      warmPiece(cur);
      if (playing) restartIfPlaying(); else paint();
    } else if (a === 'del') {
      refreshCopiesOf(b);   // live composites keep its LAST version
      const idx = bank.indexOf(b);
      bank.splice(idx, 1); storeBank();
      if (cur && cur.id === b.id) { cur.id = null; cur.gone = b.id; }   // still loaded, no longer saved
      paint();
      toast('Deleted “' + b.name + '”', 'Undo', () => {
        bank.splice(Math.min(idx, bank.length), 0, b); storeBank();
        if (cur && !cur.id && cur.gone === b.id) { cur.id = b.id; cur.gone = false; }
        paint();
      });
    } else if (a === 'ver') {
      newVersionOf(b);
    } else if (a === 'tree') {
      openTree(b.name, b.comp);
    } else if (a === 'add') {
      compAdd(b);
    } else if (a === 'drive') {
      if (exporting && exporting.id === b.id) { exporting.cancel(); return; }
      openExport(b);
    }
  }

  // ── EXPORT TO DRIVE ──────────────────────────────────────────────────────
  // Records the piece in real time off the master tap (the same tap Bloom's
  // capture uses), encodes a WAV and uploads it to bloops/exports, where the
  // Player lists it. A song exports whole; a loop four times round; an endless
  // piece its first three minutes.
  let gisLoading = null;
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (gisLoading) return gisLoading;
    gisLoading = new Promise((res, rej) => {
      // 10-tracks may already have asked for it — wait on that tag, never load it twice
      const had = document.querySelector('script[src^="https://accounts.google.com/gsi/client"]');
      if (had) {
        const t = setInterval(() => { if (window.google && google.accounts && google.accounts.oauth2) { clearInterval(t); res(); } }, 100);
        setTimeout(() => { clearInterval(t); if (!(window.google && google.accounts && google.accounts.oauth2)) { gisLoading = null; rej(new Error('Could not load Google sign-in')); } }, 15000);
        return;
      }
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => res(); s.onerror = () => { gisLoading = null; rej(new Error('Could not load Google sign-in')); };
      document.head.appendChild(s);
    });
    return gisLoading;
  }
  function getToken() {
    try { const t = window.SharedAuth && SharedAuth.load(); if (t && t.token) return Promise.resolve(t.token); } catch (e) {}
    return loadGis().then(() => new Promise((res, rej) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: window.APP_CONFIG.clientId, scope: DRIVE_SCOPE,
        callback: (r) => {
          if (r && r.access_token) { try { SharedAuth.save(r.access_token, r.expires_in); } catch (e) {} res(r.access_token); }
          else rej(new Error((r && r.error) || 'Sign-in was cancelled'));
        },
        error_callback: (e) => rej(new Error((e && e.message) || 'Sign-in was cancelled')),
      });
      client.requestAccessToken({ prompt: '' });
    }));
  }
  async function driveFolder(token, name, parent) {
    const q = "name='" + name.replace(/'/g, "\\'") + "' and mimeType='application/vnd.google-apps.folder' and trashed=false and '" + parent + "' in parents";
    const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=files(id)&q=' + encodeURIComponent(q), { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error('Drive search failed (' + r.status + ')');
    const j = await r.json();
    if (j.files && j.files.length) return j.files[0].id;
    const c = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] }),
    });
    if (!c.ok) throw new Error('Could not create the ' + name + ' folder (' + c.status + ')');
    return (await c.json()).id;
  }
  // ── ☁ KEEP ON DRIVE — your Pieces in one file on Google Drive ─────────────
  // `bloops/lessen/pieces.json` = {v, saved, pieces:[bank entries + `mod`],
  // gone:{id: ms}}. Browser storage is the working copy; Drive is where they
  // persist (a cleared browser, another device). A sync MERGES both ways:
  //   • what changed here is found by HASH against the last sync
  //     (`lessen.sync.seen` {id: hash}), so no save / update / delete / undo
  //     site has to remember to stamp anything — a changed entry gets `mod` now;
  //   • an id seen at the last sync and missing now was DELETED here → a
  //     tombstone, so it does not come back from Drive (and a Piece deleted on
  //     another device goes here); a Piece brought back later is newer than its
  //     tombstone and wins;
  //   • the same Piece changed in both places: the newer `mod` wins.
  // Syncs: turning it on, opening the page, a few seconds after any change, and
  // coming back to the page. Background syncs never pop up a sign-in — with no
  // valid token they wait for a tap on ☁.
  const SYNC_KEY = 'lessen.sync.v1';   // {on, fileId, seen, gone, at}
  const GONE_KEEP_MS = 90 * 864e5;     // tombstones are forgotten after 90 days
  let syncSt = { on: false, fileId: null, seen: {}, gone: {}, at: 0 };
  try { Object.assign(syncSt, JSON.parse(localStorage.getItem(SYNC_KEY) || '{}')); } catch (e) {}
  const sync = { busy: false, again: false, timer: null, msg: '', need: false };
  function storeSync() { try { localStorage.setItem(SYNC_KEY, JSON.stringify(syncSt)); } catch (e) {} }
  function hashOf(b) {
    const s = JSON.stringify(Object.assign({}, b, { mod: 0 }));
    let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36) + ':' + s.length;
  }
  const modOf = (b) => b.mod || b.created || 0;
  async function driveJson(token, url, opts) {
    const r = await fetch(url, Object.assign({}, opts, { headers: Object.assign({ Authorization: 'Bearer ' + token }, (opts && opts.headers) || {}) }));
    if (r.status === 401) { try { SharedAuth.clear(); } catch (e) {} throw Object.assign(new Error('signed out'), { auth: true }); }
    if (!r.ok) throw new Error('Drive said ' + r.status);
    return r;
  }
  async function syncFile(token) {
    if (syncSt.fileId) {
      try { const r = await driveJson(token, 'https://www.googleapis.com/drive/v3/files/' + syncSt.fileId + '?fields=id,trashed'); const j = await r.json(); if (!j.trashed) return syncSt.fileId; } catch (e) { if (e.auth) throw e; }
    }
    const root = await driveFolder(token, 'bloops', 'root'), dir = await driveFolder(token, 'lessen', root);
    const q = "name='pieces.json' and trashed=false and '" + dir + "' in parents";
    const r = await driveJson(token, 'https://www.googleapis.com/drive/v3/files?fields=files(id)&q=' + encodeURIComponent(q));
    const j = await r.json();
    if (j.files && j.files.length) { syncSt.fileId = j.files[0].id; return syncSt.fileId; }
    // none yet: create it empty, then the merge below fills it
    const meta = { name: 'pieces.json', parents: [dir], mimeType: 'application/json' };
    const body = new FormData();
    body.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
    body.append('file', new Blob(['{"v":1,"pieces":[],"gone":{}}'], { type: 'application/json' }));
    const c = await driveJson(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', body });
    syncSt.fileId = (await c.json()).id;
    return syncSt.fileId;
  }
  function syncToken(interactive) {
    try { const t = window.SharedAuth && SharedAuth.load(); if (t && t.token) return Promise.resolve(t.token); } catch (e) {}
    return interactive ? getToken() : Promise.reject(Object.assign(new Error('signed out'), { auth: true }));
  }
  async function runSync(interactive) {
    if (!syncSt.on) return;
    if (sync.busy) { sync.again = true; return; }
    sync.busy = true; sync.msg = 'Syncing…'; paintSync();
    try {
      const token = await syncToken(interactive);
      const fid = await syncFile(token);
      const remote = await (await driveJson(token, 'https://www.googleapis.com/drive/v3/files/' + fid + '?alt=media')).json().catch(() => ({}));
      const now = Date.now();
      // 1. what changed here since the last sync, and what was deleted here
      const gone = Object.assign({}, syncSt.gone);
      bank.forEach((b) => { if (syncSt.seen[b.id] !== hashOf(b)) b.mod = now; });
      Object.keys(syncSt.seen).forEach((id) => { if (!bank.some((b) => b.id === id)) gone[id] = Math.max(gone[id] || 0, now); });
      Object.entries((remote && remote.gone) || {}).forEach(([id, t]) => { gone[id] = Math.max(gone[id] || 0, +t || 0); });
      // 2. merge
      const rmap = new Map(((remote && remote.pieces) || []).map((r) => [r.id, r]));
      let changed = false;
      const out = [];
      bank.forEach((l) => {
        const r = rmap.get(l.id); rmap.delete(l.id);
        if (gone[l.id] && gone[l.id] >= modOf(l) && !(r && modOf(r) > gone[l.id])) { changed = true; return; }   // deleted elsewhere
        if (r && modOf(r) > modOf(l)) { out.push(r); changed = true; } else out.push(l);
      });
      const fresh = [...rmap.values()].filter((r) => !(gone[r.id] && gone[r.id] >= modOf(r)));
      if (fresh.length) { out.unshift(...fresh); changed = true; }
      out.forEach((b) => { if (gone[b.id] && modOf(b) > gone[b.id]) delete gone[b.id]; });   // brought back: newer than its tombstone
      Object.keys(gone).forEach((id) => { if (now - gone[id] > GONE_KEEP_MS) delete gone[id]; });
      // 3. write both ends
      const file = { v: 1, saved: now, pieces: out, gone };
      await driveJson(token, 'https://www.googleapis.com/upload/drive/v3/files/' + fid + '?uploadType=media', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(file) });
      if (changed) {
        bank.length = 0; out.forEach((b) => bank.push(b));
        sync.quiet = true; storeBank(); sync.quiet = false;
        if (cur && cur.id && !bank.some((b) => b.id === cur.id)) cur.id = null;   // deleted on another device: still loaded, now unsaved
      } else { sync.quiet = true; storeBank(); sync.quiet = false; }   // the new `mod` stamps
      syncSt.seen = {}; bank.forEach((b) => { syncSt.seen[b.id] = hashOf(b); });
      syncSt.gone = gone; syncSt.at = now; storeSync();
      sync.need = false;
      sync.msg = 'Synced ' + new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ' · ' + bank.length + (bank.length === 1 ? ' Piece' : ' Pieces');
      if (changed) paint();
    } catch (e) {
      console.warn('[lessen] drive sync', e);
      sync.need = !!e.auth;
      sync.msg = e.auth ? 'Signed out of Drive — tap ☁ to reconnect' : 'Could not reach Drive (' + (e.message || e) + ') — will try again';
    }
    sync.busy = false; paintSync();
    if (sync.again) { sync.again = false; runSync(false); }
  }
  // a change here: sync a few seconds later (one sync for a burst of edits)
  function syncSoon() {
    if (!syncSt.on || sync.quiet) return;
    clearTimeout(sync.timer); sync.timer = setTimeout(() => runSync(false), 4000);
  }
  function onSyncTap() {
    if (!syncSt.on) { syncSt.on = true; storeSync(); runSync(true); return; }
    if (sync.need || !sync.busy) { runSync(true); return; }   // signed out, or a manual sync now
  }
  function paintSync() {
    const b = $('ls-sync'); if (!b) return;
    b.classList.toggle('on', !!syncSt.on);
    b.setAttribute('aria-pressed', String(!!syncSt.on));
    b.textContent = syncSt.on ? '☁ On Drive' : '☁ Keep on Drive';
    $('ls-sync-off').hidden = !syncSt.on;
    $('ls-sync-st').textContent = syncSt.on ? (sync.msg || 'Syncing…')
      : 'Pieces live in this browser only — keep them on Google Drive to keep them safe and on every device';
  }
  function onSyncOff() {
    syncSt.on = false; storeSync(); sync.msg = '';
    toast('Drive sync off — your Pieces stay here and on Drive as they are');
    paintSync();
  }

  async function driveUpload(token, blob, fileName) {
    const root = await driveFolder(token, 'bloops', 'root');
    const folder = await driveFolder(token, 'exports', root);
    const init = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type, 'X-Upload-Content-Length': String(blob.size) },
      body: JSON.stringify({ name: fileName, parents: [folder] }),
    });
    if (!init.ok) throw new Error('Upload could not start (' + init.status + ')');
    const url = init.headers.get('Location');
    const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': blob.type }, body: blob });
    if (!put.ok) throw new Error('Upload failed (' + put.status + ')');
  }

  // Raw PCM off the master tap through Bloops' recorder worklet (no lossy encode,
  // no decodeAudioData). Resolves with an AudioBuffer, or null if cancelled.
  function recordPCM(seconds, onTick) {
    return new Promise((resolve, reject) => {
      const tap = (typeof _ambMasterTapNode === 'function') ? _ambMasterTapNode() : null;
      const ac = Tone.getContext().rawContext;
      if (!tap) { reject(new Error('Master output unavailable')); return; }
      if (typeof _bloopsRecorderReady === 'undefined' || !_bloopsRecorderReady) { reject(new Error('The recorder is not ready yet — try again in a moment')); return; }
      const recCtx = (typeof _bloopsRecorderNative !== 'undefined' && _bloopsRecorderNative) || ac;
      const rec = new AudioWorkletNode(recCtx, 'bloops-recorder', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      const sink = recCtx.createGain(); sink.gain.value = 0;
      const bridge = ac.createMediaStreamDestination();
      const src = recCtx.createMediaStreamSource(bridge.stream);
      const Ls = [], Rs = []; let frames = 0, done = false;
      rec.port.onmessage = (ev) => { const d = ev.data; if (!d || !d.l || done) return; Ls.push(d.l); Rs.push(d.r); frames += d.l.length; };
      tap.connect(bridge); src.connect(rec); rec.connect(sink); sink.connect(recCtx.destination);
      const sr = recCtx.sampleRate || 48000;
      const tick = setInterval(() => { onTick(frames / sr); if (frames / sr >= seconds) finish(false); }, 250);
      function teardown() {
        clearInterval(tick);
        try { tap.disconnect(bridge); } catch (e) {}
        try { src.disconnect(); rec.disconnect(); sink.disconnect(); } catch (e) {}
      }
      function finish(cancelled) {
        if (done) return;
        try { rec.port.postMessage({ stop: true }); } catch (e) {}
        // one beat for the worklet's final flush to arrive
        setTimeout(() => {
          done = true; teardown();
          if (cancelled) { resolve(null); return; }
          const n = Math.min(frames, Math.round(seconds * sr));
          const buf = new AudioBuffer({ length: Math.max(1, n), numberOfChannels: 2, sampleRate: sr });
          const l = buf.getChannelData(0), r = buf.getChannelData(1);
          let o = 0;
          for (let i = 0; i < Ls.length && o < n; i++) { const k = Math.min(Ls[i].length, n - o); l.set(Ls[i].subarray(0, k), o); r.set(Rs[i].subarray(0, k), o); o += k; }
          resolve(buf);
        }, 120);
      }
      recordPCM._finish = finish;
    });
  }

  // ── EXPORT OPTIONS — how long, and whether it fades in / out ─────────────
  // The length is the file's; a piece shorter than it keeps playing (a Song or a
  // composite simply carries on — the engine has no end of its own). The fades
  // are written onto the recording afterwards, sample-exact, with the engine's
  // own fade-in and the Song-end fade both off, and the lead-in silence before
  // the first sound trimmed — so the file starts on the music. Choices are
  // remembered (`lessen.exp`).
  const EXP_IN = [[0, 'Off'], [2, '2 s'], [6, '6 s']];
  const EXP_OUT = [[0, 'Off'], [4, '4 s'], [10, '10 s']];
  const EXP_LENS = [30, 60, 90, 120, 180, 300, 600];
  let expPrefs = { fin: 2, fout: 4 };
  try { Object.assign(expPrefs, JSON.parse(localStorage.getItem('lessen.exp') || '{}')); } catch (e) {}
  let expFor = null;
  // the piece's own length, when it has one: a Song, a composite, one pass of a loop
  function wholeOf(b) {
    if (b.comp) { try { return compSec(b.comp, rootPath(b)); } catch (e) { return 0; } }
    return (b.meta.length === 'song' || b.meta.length === 'loop') && b.meta.durSec > 0 ? b.meta.durSec : 0;
  }
  function openExport(b) {
    if (exporting) return;
    expFor = b;
    const whole = wholeOf(b), loop = !b.comp && b.meta.length === 'loop';
    const opts = [];
    if (whole && !loop) opts.push(['whole', 'The whole piece (' + fmtTime(whole) + ')']);
    if (loop) { const n = Math.max(2, Math.ceil(30 / whole)); opts.push(['x' + n, n + ' times round (' + fmtTime(n * whole) + ')']); }
    EXP_LENS.forEach((s) => opts.push([String(s), fmtTime(s)]));
    const dflt = opts[0][0] === 'whole' || loop ? opts[0][0] : '180';
    $('ls-exp-len').innerHTML = opts.map(([v, lab]) => '<option value="' + v + '"' + (v === dflt ? ' selected' : '') + '>' + esc(lab) + '</option>').join('');
    $('ls-exp-title').textContent = 'Export “' + b.name + '”';
    paintExport();
    $('ls-exp').showModal();
  }
  function expSecs() {
    const v = $('ls-exp-len').value, b = expFor;
    if (v === 'whole') return wholeOf(b);
    if (v[0] === 'x') return (+v.slice(1)) * wholeOf(b);
    return +v;
  }
  function paintExport() {
    const seg = (host, list, val, attr) => { $(host).innerHTML = list.map(([n, lab]) => '<button type="button" class="' + (n === val ? 'sel' : '') + '" data-' + attr + '="' + n + '" role="radio" aria-checked="' + (n === val) + '">' + lab + '</button>').join(''); };
    seg('ls-exp-in', EXP_IN, expPrefs.fin, 'fin');
    seg('ls-exp-out', EXP_OUT, expPrefs.fout, 'fout');
    const s = expSecs();
    $('ls-exp-hint').textContent = 'A ' + fmtTime(s) + ' WAV in bloops/exports on your Drive. It records as it plays, so it takes ' + fmtTime(s) + ' — keep this page open.' +
      (expPrefs.fin + expPrefs.fout > s ? ' (The fades are longer than the piece — they will be shortened to fit.)' : '');
  }
  // the fades and the lead-in trim, onto the finished recording
  function finishTake(buf, fin, fout, want) {
    const sr = buf.sampleRate, chs = [0, 1].map((c) => buf.getChannelData(Math.min(c, buf.numberOfChannels - 1)));
    // the lead-in: Play starts the music a scheduling lead after the recording starts
    let lead = 0;
    const maxLead = Math.min(buf.length, Math.round(1.5 * sr));
    while (lead < maxLead && Math.abs(chs[0][lead]) < 0.001 && Math.abs(chs[1][lead]) < 0.001) lead++;
    const n = Math.min(buf.length - lead, Math.round(want * sr));   // exactly the length asked for
    const out = new AudioBuffer({ length: Math.max(1, n), numberOfChannels: 2, sampleRate: sr });
    const total = n / sr, k = (fin + fout > total) ? total / (fin + fout) : 1;   // fades longer than the take share it
    const nIn = Math.round(fin * k * sr), nOut = Math.round(fout * k * sr);
    const curve = (x) => 0.5 - 0.5 * Math.cos(Math.PI * x);   // smooth at both ends — no corner to hear
    for (let c = 0; c < 2; c++) {
      const src = chs[c], d = out.getChannelData(c);
      d.set(src.subarray(lead, lead + n));
      for (let i = 0; i < nIn; i++) d[i] *= curve(i / nIn);
      for (let i = 0; i < nOut; i++) d[n - 1 - i] *= curve(i / nOut);
    }
    return out;
  }
  async function exportToDrive(b, secs, fin, fout) {
    if (exporting) return;
    let token;
    try { token = await getToken(); }
    catch (e) { toast('Not exported — ' + e.message); return; }
    if (playing) stop();
    cur = workingCopy(b);
    secs += 1;   // room for the lead-in the finish trims off
    let cancelled = false;
    exporting = { id: b.id, label: 'Recording 0:00 / ' + fmtTime(secs - 1), cancel: () => { cancelled = true; try { recordPCM._finish && recordPCM._finish(true); } catch (e) {} } };
    paint();
    const setLabel = (s) => {
      exporting && (exporting.label = s);
      const el = document.querySelector('.item[data-id="' + b.id + '"] [data-meta]'); if (el) el.textContent = s;
    };
    try {
      const recP = recordPCM(secs, (t) => setLabel('Recording ' + fmtTime(t) + ' / ' + fmtTime(secs - 1)));
      play({ noFadeIn: true });
      let buf = await recP;
      const ex = exporting; exporting = null;   // so stop() does not cancel what just finished
      stop(); exporting = ex;
      if (!buf || cancelled) { exporting = null; toast('Export cancelled'); paint(); return; }
      setLabel('Uploading…');
      buf = finishTake(buf, fin, fout, secs - 1);
      const wav = audioBufferToWav(buf);
      const blob = wav instanceof Blob ? wav : new Blob([wav], { type: 'audio/wav' });
      const fileName = b.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.wav';
      try { token = await getToken(); } catch (e) {}
      await driveUpload(token, blob.type ? blob : new Blob([blob], { type: 'audio/wav' }), fileName);
      exporting = null;
      toast('Exported “' + fileName + '” to bloops/exports');
    } catch (e) {
      console.error('[lessen] export failed', e);
      exporting = null;
      toast('Not exported — ' + ((e && e.message) || e));
    }
    paint();
  }

  // ── COMPOSITE: saved pieces interleaved into one piece ───────────────────
  // A composite is a sequence of entries — a part (a saved piece) and how many
  // bars it plays — e.g. A 8 · B 8 · A 4 · C 16. It plays as Bloom AREAS in
  // sequence (`orch.mode = 'sequence'`): one area per entry, so a part that
  // returns is a second copy of the same piece. Each area carries its piece's own
  // tempo, key, layers and FX, lasts `bars` bars (`playsUnit: 'bars'`, one play)
  // and hands over on Bloom's own area boundary.
  // SNAPSHOT OR LIVE (`comp.snap`, absent = snapshot): a snapshot plays the copy
  // each part was when added; a LIVE composite reads every part from its Piece at
  // use time, so edits to that Piece reach every composite using it. Every read
  // goes through `partOf` — see it for the deleted-Piece and loop rules.
  const COMP_KEY = 'lessen.comp.v1';
  // every whole count to 16 (odd ones too — a 3, 5 or 7-bar phrase), then by fours to 32
  const BAR_OPTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20, 24, 28, 32];
  // unit-Piece colours — kept clear of the four degree colours (--deg1…4)
  const LETTER_COL = ['#9ae6b4', '#feb2b2', '#81e6d9', '#e9d8a6', '#c6f68d', '#f6c1ff'];
  const letterOf = (i) => String.fromCharCode(65 + (i % 26));
  // ── THE ONE READ OF A PART ──────────────────────────────────────────────
  // Snapshot (or no Piece to follow): the stored copy. Live: the Piece as it is
  // in the bank now. A deleted Piece plays its last copy (`gone`); a live link
  // that would loop back into a composite already being read (`path` = the
  // composites on the way down) plays its stored copy, locked (`loop`), so the
  // read always ends.
  function isLive(comp) { return !!comp && comp.snap === false; }
  const subPath = (path, P) => (P && P.bankId ? (path || []).concat(P.bankId) : (path || []));
  function partOf(comp, i, path) {
    const P = comp.parts[i];
    if (!isLive(comp) || !P.bankId) return P;
    const b = bank.find((x) => x.id === P.bankId);
    if (!b) return Object.assign({}, P, { gone: true });
    if (b.comp && (path || []).includes(b.id)) return Object.assign({}, P, { loop: true, comp: P.comp ? Object.assign({}, P.comp, { snap: true }) : null });
    return { bankId: b.id, name: b.name, meta: b.meta, cfg: b.comp ? null : b.cfg, comp: b.comp || null, live: true };
  }
  // DEGREE OF COMPOSITION: a Piece is 0; a composite is 1 + its deepest part
  function degreeOf(comp, path) {
    if (!comp) return 0;
    return 1 + Math.max(0, ...comp.parts.map((_, i) => { const P = partOf(comp, i, path); return degreeOf(P.comp, subPath(path, P)); }));
  }
  function degColor(d) { return 'var(--deg' + Math.min(4, Math.max(1, d)) + ')'; }
  function degPill(d) { return d > 0 ? '<span class="deg-pill" style="--degc:' + degColor(d) + '" title="A composite ' + d + (d === 1 ? ' level' : ' levels') + ' deep">Level ' + d + '</span>' : ''; }
  let draft = loadDraft();
  function loadDraft() {
    try { const d = JSON.parse(localStorage.getItem(COMP_KEY) || 'null'); if (d && Array.isArray(d.parts) && Array.isArray(d.seq)) return d; } catch (e) {}
    return { parts: [], seq: [] };
  }
  function storeDraft() { try { localStorage.setItem(COMP_KEY, JSON.stringify(draft)); } catch (e) { toast('Could not keep the composite — storage is full.'); } }
  function compOpen() { const d = $('ls-comp'); return !!(d && d.open && !$('ls-comp-body').hidden); }
  // the Pieces / Composite headings open and close their sections (`lessen.secOpen` {id: true})
  let secOpenSt = {};
  try { secOpenSt = JSON.parse(localStorage.getItem('lessen.secOpen') || '{}') || {}; } catch (e) {}
  function setSecOpen(id, open) {
    const body = $(id), btn = document.querySelector('[data-sec-body="' + id + '"]'); if (!body || !btn) return;
    body.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    secOpenSt[id] = open; try { localStorage.setItem('lessen.secOpen', JSON.stringify(secOpenSt)); } catch (e) {}
    if (id === 'ls-comp-body') paintBank();   // the bank's ＋ (add to composite) follows the composite being open
  }
  function barSecOf(meta) { return (60 / Math.max(20, +meta.bpm || 120)) * 4; }
  // RECURSIVE: a part may itself be a composite. It plays its whole sequence,
  // `times` over (its row has × repeats, not bars); everything else is a piece
  // playing `bars` bars at its own tempo. Parts are snapshots, so a composite can
  // never contain itself.
  const timesOf = (en) => Math.max(1, (en.times | 0) || 1);
  function entrySec(en, comp, path) { const P = partOf(comp, en.p, path); return P.comp ? timesOf(en) * compSec(P.comp, subPath(path, P)) : en.bars * barSecOf(P.meta); }
  function compSec(comp, path) { return comp.seq.reduce((t, en) => t + entrySec(en, comp, path), 0); }
  function leafSec(lf) { return lf.bars * (60 / Math.max(20, lf.bpm)) * 4; }
  // every piece a composite plays, in order, nested composites expanded
  function leavesOf(comp, prefix, path) {
    const out = [];
    comp.seq.forEach((en) => {
      const P = partOf(comp, en.p, path), tag = (prefix || '') + letterOf(en.p);
      if (P.comp) { const sub = leavesOf(P.comp, tag + '.', subPath(path, P)); for (let k = 0; k < timesOf(en); k++) out.push(...sub); }
      else out.push({ cfg: P.cfg, meta: P.meta, bpm: +P.meta.bpm || 120, bars: en.bars, name: P.name, tag, key: P.bankId || P.name });
    });
    return out;
  }

  // A composite's stats, from its parts AS THEY ARE NOW (a live part can change)
  function compMeta(comp, path) {
    const leaves = leavesOf(comp, '', path);
    const bpms = leaves.map((x) => x.bpm), lo = Math.min.apply(null, bpms), hi = Math.max.apply(null, bpms);
    return { bpm: lo === hi ? lo : lo + '–' + hi, key: comp.parts.length + ' parts', prog: comp.seq.map((en) => letterOf(en.p)).join(' '),
      bars: leaves.reduce((t, x) => t + x.bars, 0), durSec: compSec(comp, path) };
  }
  function rootPath(entry) { return entry && entry.id ? [entry.id] : []; }
  function syncCompMeta(entry) { if (entry && entry.comp && entry.meta) Object.assign(entry.meta, compMeta(entry.comp, rootPath(entry))); }
  // 🔒 turning Snapshots ON locks every part as it is NOW, all the way down
  function freeze(comp, path) {
    comp.parts = comp.parts.map((P, i) => {
      const r = partOf(comp, i, path);
      const np = { bankId: P.bankId, name: r.name, meta: clone(r.meta), cfg: r.cfg ? clone(r.cfg) : null, comp: r.comp ? clone(r.comp) : null };
      if (np.comp) freeze(np.comp, subPath(path, np));
      return np;
    });
    comp.snap = true;
  }
  // A Piece about to be deleted: refresh the stored copy wherever a composite
  // links it, so a live composite keeps the Piece's LAST version, not its first.
  function refreshCopiesOf(b) {
    const walk = (comp) => {
      if (!comp) return;
      comp.parts.forEach((P) => {
        if (P.bankId === b.id) { P.name = b.name; P.meta = clone(b.meta); P.cfg = b.comp ? null : clone(b.cfg); P.comp = b.comp ? clone(b.comp) : null; }
        else walk(P.comp);
      });
    };
    bank.forEach((x) => walk(x.comp)); walk(draft); if (cur) walk(cur.comp);
  }
  // ONE HOME for this setting: Combine Pieces. It names what it applies to —
  // the composite being edited (`draft.editId`) or the next new one.
  const editingEntry = () => (draft.editId ? bank.find((x) => x.id === draft.editId && x.comp) : null) || null;
  function snapToggleHtml(comp) {
    const on = !isLive(comp), ed = editingEntry();
    return '<div class="snap-row"><button type="button" class="btn tog' + (on ? ' on' : '') + '" data-a="snap" aria-pressed="' + on + '">🔒 Use snapshots</button>' +
      '<div class="hint">' + (ed ? 'For “' + esc(ed.name) + '”. ' : 'For the new composite. ') + '</div>' +
      '<div class="hint">' + (on ? 'On — the parts are locked copies; editing those Pieces won’t change this composite.'
        : 'Off — 🔗 the parts follow their Pieces; edit a Piece and every composite using it changes too.') + '</div></div>';
  }

  // ✎ load the current composite into Combine Pieces to edit it in place
  function editCurrent(reveal) {
    if (!(cur && cur.comp)) return;
    draft = clone(cur.comp);
    if (cur.id && bank.some((b) => b.id === cur.id)) draft.editId = cur.id;
    storeDraft();
    if (reveal) { setSecOpen('ls-comp-body', true); $('ls-comp').open = true; $('ls-comp').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    paintComp(); paintBank();
    toast(draft.editId ? 'Editing “' + cur.name + '” — change it, then ✓ Update' : 'Loaded into the sequence — change it, then Make composite');
  }
  function compAdd(b) {
    if (draft.editId && b.id === draft.editId) { toast('A composite can’t contain itself'); return; }
    let p = draft.parts.findIndex((x) => x.bankId === b.id);
    if (p < 0) {
      draft.parts.push(b.comp
        ? { bankId: b.id, name: b.name, meta: clone(b.meta), cfg: null, comp: clone(b.comp) }
        : { bankId: b.id, name: b.name, meta: clone(b.meta), cfg: clone(b.cfg) });
      p = draft.parts.length - 1;
    }
    const nat = b.meta && b.meta.bars;
    draft.seq.push(b.comp ? { p, times: 1 } : { p, bars: BAR_OPTS.includes(nat) && nat <= 16 ? nat : 8 });
    storeDraft(); paintComp();
    toast(letterOf(p) + ' · “' + b.name + '” added');
  }
  // drop parts no entry uses any more, renumbering what is left
  function compPrune() {
    const used = draft.parts.map((_, i) => draft.seq.some((en) => en.p === i));
    const map = []; let n = 0;
    used.forEach((u, i) => { map[i] = u ? n++ : -1; });
    draft.parts = draft.parts.filter((_, i) => used[i]);
    draft.seq.forEach((en) => { en.p = map[en.p]; });
  }
  function paintComp() {
    const host = $('ls-seq');
    const total = compSec(draft, []);
    $('ls-comp-snap').innerHTML = snapToggleHtml(draft);
    $('ls-comp-sum').textContent = draft.seq.length ? draft.seq.map((en) => letterOf(en.p)).join(' ') + ' · ' + fmtTime(total) : '';
    const ed = editingEntry();
    if (draft.editId && !ed) delete draft.editId;   // its Piece was deleted — this is a new composite now
    $('ls-comp-editing').hidden = !ed;
    $('ls-comp-editing').textContent = ed ? '✎ Editing “' + ed.name + '” — ✓ Update saves into it; ✦ Make new keeps it and makes another' : '';
    $('ls-comp-update').hidden = !ed;
    $('ls-comp-update').textContent = ed ? '✓ Update “' + ed.name + '”' : '';
    $('ls-comp-update').disabled = draft.seq.length < 2;
    $('ls-comp-make').textContent = ed ? '✦ Make new' : '✦ Make composite';
    $('ls-comp-make').classList.toggle('alt', !!ed);
    $('ls-comp-make').disabled = draft.seq.length < 2;
    $('ls-comp-clear').disabled = !draft.seq.length && !ed;
    $('ls-comp-edit').hidden = !(cur && cur.comp) || (ed && cur.id === ed.id);
    if (!draft.seq.length) { host.innerHTML = '<div class="hint seq-empty">Nothing yet — tap ＋ on one of your Pieces above to add it.</div>'; return; }
    host.innerHTML = draft.seq.map((en, i) => {
      const P = partOf(draft, en.p, []), col = LETTER_COL[en.p % LETTER_COL.length];
      const mark = P.gone ? '⚠ Piece deleted — last copy · ' : (P.live ? '🔗 ' : '');
      const sub = mark + (P.comp ? 'composite · ' + P.comp.seq.map((x) => letterOf(x.p)).join(' ') + ' · plays whole, each time' : (P.meta.key || '') + ' · ' + P.meta.bpm + ' bpm') +
        ' · ' + fmtTime(entrySec(en, draft, []));
      const bpmLock = isLive(draft) && !P.gone;
      const amount = P.comp
        ? '<select class="sel seq-bars" data-s="times" aria-label="Repeats">' +
            [1, 2, 3, 4].map((n) => '<option value="' + n + '"' + (n === timesOf(en) ? ' selected' : '') + '>× ' + n + '</option>').join('') + '</select>'
        : '<select class="sel seq-bars" data-s="bars" aria-label="Bars">' +
            BAR_OPTS.map((n) => '<option value="' + n + '"' + (n === en.bars ? ' selected' : '') + '>' + n + (n === 1 ? ' bar' : ' bars') + '</option>').join('') + '</select>' +
          '<input type="number" class="txt seq-bpm" data-s="bpm" min="40" max="200" step="1" inputmode="numeric" value="' + (+P.meta.bpm || 120) + '" aria-label="Tempo of part ' + letterOf(en.p) + '"' +
            (bpmLock ? ' disabled title="Live part — its tempo comes from the Piece (change it there, or use snapshots)"' : '') + '>' +
          '<span class="seq-bpm-l">bpm</span>';
      return '<div class="seq-row" data-i="' + i + '">' +
        '<div class="row"><span class="seq-l" style="color:' + col + ';border-color:' + col + '">' + letterOf(en.p) + '</span>' +
          '<span class="seq-n">' + esc(P.name) + verTag(P) + '<span class="swap-ic" aria-hidden="true">▾</span><small>' + esc(sub) + '</small>' +
            '<select class="swap-sel" data-s="swap" aria-label="Piece in slot ' + letterOf(en.p) + '">' + swapOptions(P) + '</select></span>' +
          '<button type="button" class="btn sq" data-s="del" title="Remove this entry" aria-label="Remove this entry">✕</button></div>' +
        '<div class="row wrap">' + amount +
          '<span class="seq-moves"><button type="button" class="btn sq" data-s="up" title="Move earlier" aria-label="Move earlier"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="btn sq" data-s="down" title="Move later" aria-label="Move later"' + (i === draft.seq.length - 1 ? ' disabled' : '') + '>↓</button></span></div>' +
      '</div>';
    }).join('');
  }
  function onSeqClick(ev) {
    const btn = ev.target.closest('button[data-s]'); if (!btn) return;
    const i = +btn.closest('.seq-row').dataset.i, s2 = draft.seq;
    if (btn.dataset.s === 'del') { s2.splice(i, 1); compPrune(); }
    else if (btn.dataset.s === 'up' && i > 0) [s2[i - 1], s2[i]] = [s2[i], s2[i - 1]];
    else if (btn.dataset.s === 'down' && i < s2.length - 1) [s2[i + 1], s2[i]] = [s2[i], s2[i + 1]];
    storeDraft(); paintComp();
  }
  // the version tag beside a slot's name, when its Piece has versions
  function verTag(P) { const b = P.bankId && bank.find((x) => x.id === P.bankId); return b && famSize(famOf(b)) > 1 ? ' <span class="ver-pill">v' + verOf(b) + '</span>' : ''; }
  // every Piece and version that can fill a slot (not the composite being edited)
  function swapOptions(P) {
    const opt = (b) => '<option value="' + esc(b.id) + '"' + (b.id === P.bankId ? ' selected' : '') + '>' + esc(b.name + (famSize(famOf(b)) > 1 ? ' · v' + verOf(b) : '') + (b.comp ? ' (composite)' : '')) + '</option>';
    const pool = bank.filter((b) => b.id !== draft.editId);
    return (P.bankId && pool.some((b) => b.id === P.bankId) ? '' : '<option value="" selected>' + esc(P.name) + ' (as added)</option>') + pool.map(opt).join('');
  }
  // put another Piece in a slot — every entry with that letter takes it
  function swapPart(p, b) {
    draft.parts[p] = b.comp
      ? { bankId: b.id, name: b.name, meta: clone(b.meta), cfg: null, comp: clone(b.comp) }
      : { bankId: b.id, name: b.name, meta: clone(b.meta), cfg: clone(b.cfg) };
    draft.seq.forEach((en) => {
      if (en.p !== p) return;
      if (b.comp) en.times = en.times || 1;
      else if (!(en.bars > 0)) { const nat = b.meta && b.meta.bars; en.bars = BAR_OPTS.includes(nat) && nat <= 16 ? nat : 8; }
    });
  }
  function onSeqChange(ev) {
    const t = ev.target; if (!t.dataset) return;
    const en = draft.seq[+t.closest('.seq-row').dataset.i];
    if (t.dataset.s === 'swap') {
      const b = bank.find((x) => x.id === t.value); if (!b) return;
      swapPart(en.p, b); storeDraft(); paintComp();
      toast(letterOf(en.p) + ' is now “' + b.name + '”');
      return;
    }
    if (t.dataset.s === 'bars') en.bars = +t.value;
    else if (t.dataset.s === 'times') en.times = +t.value;
    else if (t.dataset.s === 'bpm') {   // a PART's tempo — every entry of that letter
      const v = Math.max(40, Math.min(200, parseInt(t.value, 10) || 0));
      const P = draft.parts[en.p];
      if (!v) { t.value = P.meta.bpm; return; }
      P.meta.bpm = v; P.cfg.bpm = v;
    } else return;
    storeDraft(); paintComp();
  }
  function onMakeComposite() {
    if (draft.seq.length < 2) return;
    const comp = clone(draft);
    delete comp.editId;
    comp.snap = draft.snap !== false;
    if (comp.snap) freeze(comp, []);   // locked as the Pieces are right now
    const meta = Object.assign({ mode: 'composite', length: 'song', mood: null, layers: [] }, compMeta(comp, []));
    const wasPlaying = playing;
    if (playing) stop();
    let name = '';
    try { if (typeof _ambRandomTrackName === 'function') name = _ambRandomTrackName(); } catch (e) {}
    cur = { cfg: null, comp, meta, id: null, name: name || 'Composite' };
    delete draft.editId; storeDraft();
    if (wasPlaying) play(); else paint();
    toast('Composite ready — press Play, or Save it');
  }
  // ✓ UPDATE: save the sequence back into the composite being edited — the same
  // Piece, so live composites that use it change with it.
  function onUpdateComposite() {
    const ed = editingEntry(); if (!ed || draft.seq.length < 2) return;
    const comp = clone(draft);
    delete comp.editId;
    comp.snap = draft.snap !== false;
    if (comp.snap) freeze(comp, [ed.id]);
    ed.comp = comp;
    Object.assign(ed.meta, compMeta(comp, [ed.id]));
    storeBank();
    if (cur && cur.id === ed.id) cur = workingCopy(ed);
    draft = clone(comp); draft.editId = ed.id; storeDraft();
    paint();
    toast('“' + ed.name + '” updated' + (playing && cur && cur.id === ed.id ? ' — from the next Play' : ''));
  }
  // EACH PART KEEPS ITS OWN TEMPO. Bloom treats the global tempo as the truth
  // and copies it back into areas (an advance captures it into the outgoing area,
  // a project snapshot into the SELECTED one) — in Bloops that is the user's
  // edit; here it stamped B's tempo onto A, so every pass after the first played
  // A at B's speed. The composite's own numbers win, every tick.
  function holdTempos() {
    if (!playing || !cur || !cur.comp || !masterBloomAreas) return;
    (masterBloomAreas.areas || []).forEach((a, i) => { const lf = curLeaves[i]; if (a && lf && lf.bpm > 0) a.bpm = lf.bpm; });
  }
  // ── 🔎 INSPECT: a composite's unit Pieces and how they are joined ─────────
  // Timeline = the flattened play order (what `loadComposite` plays), one
  // segment per unit Piece, width ∝ its seconds, one colour per Piece.
  // Structure = the nesting, each composite framed in its degree colour.
  function openTree(name, comp) {
    if (!comp) return;
    const path0 = rootPath(entryOf(comp));
    const leaves = leavesOf(comp, '', path0), total = leaves.reduce((t, lf) => t + leafSec(lf), 0) || 1;
    const keys = []; leaves.forEach((lf) => { if (!keys.includes(lf.key)) keys.push(lf.key); });
    const colOf = (key) => LETTER_COL[keys.indexOf(key) % LETTER_COL.length];
    const d = degreeOf(comp, path0);
    $('ls-tree-title').innerHTML = esc(name) + degPill(d) + ' <span class="tree-mode">' + (isLive(comp) ? '🔗 live' : '🔒 snapshots') + '</span>';
    $('ls-tree-sub').textContent = keys.length + ' unit Piece' + (keys.length === 1 ? '' : 's') + ' · ' + leaves.length + ' plays in a row · ' + fmtTime(total);
    $('ls-tree-tl').innerHTML = leaves.map((lf) => {
      const sec = leafSec(lf), pct = sec / total * 100;
      return '<div class="tl-seg" style="flex:' + sec.toFixed(3) + ' 1 0;background:' + colOf(lf.key) + '" title="' + esc(lf.tag + ' · ' + lf.name + ' · ' + lf.bars + ' bars · ' + lf.bpm + ' bpm · ' + fmtTime(sec)) + '">' + (pct >= 7 ? esc(lf.tag) : '') + '</div>';
    }).join('');
    $('ls-tree-end').textContent = fmtTime(total);
    const markOf = (P) => P.gone ? '⚠ Piece deleted — last copy · ' : P.loop ? '↻ loops back — locked copy · ' : (P.live ? '🔗 ' : '');
    const nodes = (c, prefix, path) => c.seq.map((en) => {
      const P = partOf(c, en.p, path), tag = prefix + letterOf(en.p), sp = subPath(path, P);
      if (P.comp) {
        const dd = degreeOf(P.comp, sp);
        return '<details class="tsub" open style="--degc:' + degColor(dd) + '"><summary class="tn">' +
          '<span class="tn-l" style="background:' + degColor(dd) + '">' + esc(tag) + '</span>' +
          '<span class="tn-n">' + esc(P.name) + degPill(dd) + '<small>' + markOf(P) + '× ' + timesOf(en) + ' · ' + fmtTime(entrySec(en, c, path)) + ' · composite of ' + P.comp.seq.length + (isLive(P.comp) ? ' · its parts are live' : '') + '</small></span></summary>' +
          nodes(P.comp, tag + '.', sp) + '</details>';
      }
      return '<div class="tn"><span class="tn-l" style="background:' + colOf(P.bankId || P.name) + '">' + esc(tag) + '</span>' +
        '<span class="tn-n">' + esc(P.name) + '<small>' + markOf(P) + en.bars + (en.bars === 1 ? ' bar' : ' bars') + ' · ' + P.meta.bpm + ' bpm · ' + esc(P.meta.key || '') + ' · ' + fmtTime(entrySec(en, c, path)) + '</small></span></div>';
    }).join('');
    $('ls-tree-body').innerHTML = nodes(comp, '', path0);
    const dlg = $('ls-tree');
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  }

  function entryOf(comp) { return (cur && cur.comp === comp ? cur : bank.find((x) => x.comp === comp)) || null; }
  // One Bloom area per entry, played in sequence (see the block comment).
  function loadComposite(comp) {
    curLeaves = leavesOf(comp, '', rootPath(entryOf(comp)));
    const areas = curLeaves.map((lf, i) => {
      const c = clone(lf.cfg);
      ensureVibPatches(c);
      // a part's Fill layer and its section versions need Lessen's gates, which a
      // composite does not run — so a part plays its own layers, all the way through
      const m = lf.meta || {}, drop = new Set(Object.keys(m.twins || {}).concat(m.fillId != null ? [String(m.fillId)] : []));
      if (drop.size) c.layers = (c.layers || []).filter((L) => !drop.has(String(L.id)));
      // its saved mutes and solos, baked in (nothing toggles them mid-composite)
      const ls = c.layers || [], solo = ls.some((x) => x.solo);
      ls.forEach((L) => { L.on = L.on !== false && (!solo || !!L.solo); L.solo = false; });
      c.bars = lf.bars; c.plays = 1; c.playsRandom = false; c.playsUnit = 'bars';
      c.bpm = lf.bpm;
      c.name = lf.tag + ' ' + lf.name;
      if (i > 0) c.fadeInMs = 0;
      c.playing = false;
      return c;
    });
    setTempo(areas[0].bpm);
    masterAmbient = areas[0];
    masterBloomAreas = { areas, activeIdx: 0, orch: { mode: 'sequence', shuffle: false } };
    E.getCfg();
  }

  // ── BOOT ─────────────────────────────────────────────────────────────────
  function boot() {
    if (!engineReady()) {
      $('ls-meta').textContent = 'The Bloom engine did not load — reload the page.';
      return;
    }
    E = _masterEng; _v2 = window._v2;
    // Bloops' project save has no business here (the storage guard drops its write
    // anyway) and it is not inert: its snapshot copies the live tempo into the
    // selected area — see holdTempos.
    try { window.persistWorkspace = function () {}; window.persistWorkspaceNow = function () {}; } catch (e) {}
    // Bloops' card renderer has no DOM to draw into here; the builders call it.
    _v2.render = function () {};
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      if (p.mode && MODE_LABEL[p.mode]) $('ls-mode').value = p.mode;
      if (p.length && LEN_LABEL[p.length]) $('ls-length').value = p.length;
      if (p.palette && (p.palette === 'auto' || PALETTES[p.palette])) $('ls-palette').value = p.palette;
      if (p.rests && RESTS[p.rests] != null) $('ls-rests').value = p.rests;
    } catch (e) {}
    const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify({ mode: $('ls-mode').value, length: $('ls-length').value, palette: $('ls-palette').value, rests: $('ls-rests').value })); } catch (e) {} };
    $('ls-palette').addEventListener('change', savePrefs);
    $('ls-rests').addEventListener('change', savePrefs);
    $('ls-mode').addEventListener('change', savePrefs);
    $('ls-length').addEventListener('change', savePrefs);
    $('ls-gen').addEventListener('click', onGenerate);
    $('ls-play').addEventListener('click', onPlay);
    try { $('ls-cfg').hidden = localStorage.getItem('lessen.cfgOpen') !== '1'; } catch (e) {}
    // CONFIG TABS: Sound · Changes · Options — one always open (`lessen.cfgTab`)
    let cfgTab = 'sound';
    try { cfgTab = localStorage.getItem('lessen.cfgTab') || 'sound'; } catch (e) {}
    const paintCfgTabs = () => {
      document.querySelectorAll('#ls-cfg [data-ctab]').forEach((b) => { const on = b.dataset.ctab === cfgTab; b.classList.toggle('sel', on); b.setAttribute('aria-selected', String(on)); });
      ['sound', 'changes', 'opts'].forEach((k) => { $('ls-cfg-' + k).hidden = k !== cfgTab; });
    };
    document.querySelector('#ls-cfg .cfg-tabs').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-ctab]'); if (!b) return;
      cfgTab = b.dataset.ctab; try { localStorage.setItem('lessen.cfgTab', cfgTab); } catch (e) {}
      paintCfgTabs();
    });
    paintCfgTabs();
    paintStopCfg();
    // ↺ RESET CONFIG — every Config setting to its default (Undo from the message)
    $('ls-lu-mode').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-lum]'); if (!b) return; luOpt.on = b.dataset.lum === 'manual'; storeLu(); paintCfg(); });
    $('ls-lu-n').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-lun]'); if (!b) return; luOpt.n = +b.dataset.lun; storeLu(); paintCfg(); });
    $('ls-lu-list').addEventListener('change', (ev) => { const t = ev.target; if (!t.dataset || t.dataset.lus == null) return; luOpt.slots = luOpt.slots.slice(); luOpt.slots[+t.dataset.lus] = t.value; storeLu(); t.blur(); paintCfg(); });
    $('ls-cfg-reset').addEventListener('click', () => {
      const was = { mode: $('ls-mode').value, palette: $('ls-palette').value, rests: $('ls-rests').value, length: $('ls-length').value,
        form: clone(formOpt), keep: clone(keepOpt), auto: autosaveOn, stop: clone(stopPref), lu: clone(luOpt) };
      const apply = (v) => {
        $('ls-mode').value = v.mode; $('ls-palette').value = v.palette; $('ls-rests').value = v.rests; $('ls-length').value = v.length;
        try { localStorage.setItem(PREFS_KEY, JSON.stringify({ mode: v.mode, length: v.length, palette: v.palette, rests: v.rests })); } catch (e) {}
        Object.keys(formOpt).forEach((k) => { delete formOpt[k]; }); Object.assign(formOpt, clone(v.form)); storeForm();
        keepOpt.prog = !!v.keep.prog; keepOpt.layers = !!v.keep.layers; try { localStorage.setItem('lessen.keep', JSON.stringify(keepOpt)); } catch (e) {}
        stopPref = clone(v.stop); try { localStorage.setItem('lessen.stop', JSON.stringify(stopPref)); } catch (e) {}
        luOpt = clone(v.lu || { on: false, n: 4, slots: [] }); storeLu();
        $('ls-form-plays').dataset.n = '';   // rebuild the section cards
        setAutosave(v.auto); paintStopCfg(); paintCfg(); paint();
      };
      apply({ mode: 'band', palette: 'auto', rests: 'normal', length: 'endless', form: { n: 0, order: '', plays: {}, chords: {}, lens: {} },
        keep: { prog: false, layers: false }, auto: true, stop: { mode: 'now', fade: 6 } });
      toast('Config back to its defaults', 'Undo', () => apply(was));
    });
    $('ls-stop-mode').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-sm]'); if (!b) return;
      stopPref.mode = b.dataset.sm; try { localStorage.setItem('lessen.stop', JSON.stringify(stopPref)); } catch (e) {}
      paintStopCfg();
    });
    $('ls-stop-fade').addEventListener('input', () => {
      stopPref.fade = +$('ls-stop-fade').value; $('ls-stop-fade-val').textContent = stopPref.fade + ' s';
      try { localStorage.setItem('lessen.stop', JSON.stringify(stopPref)); } catch (e) {}
    });
    $('ls-stop-fade').addEventListener('change', paintStopCfg);
    $('ls-cfg-tog').addEventListener('click', () => {
      $('ls-cfg').hidden = !$('ls-cfg').hidden;
      try { localStorage.setItem('lessen.cfgOpen', $('ls-cfg').hidden ? '0' : '1'); } catch (e) {}
      paintCfg();
    });
    ['ls-mode', 'ls-palette', 'ls-rests', 'ls-length'].forEach((id) => $(id).addEventListener('change', paintCfg));
    $('ls-form-mode').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-fm]'); if (!b) return;
      const manual = b.dataset.fm === 'manual'; if (manual === !!formOpt.n) return;
      if (manual) { formOpt.n = formOpt.count || 2; if (!formOpt.order) formOpt.order = FORM_PRESETS[formOpt.n][0]; }
      else { formOpt.count = formOpt.n; formOpt.n = 0; }
      storeForm(); paintCfg();
    });
    $('ls-form-n').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-fn]'); if (!b) return;
      formOpt.n = +b.dataset.fn; formOpt.count = formOpt.n;
      if (formOpt.n) formOpt.order = FORM_PRESETS[formOpt.n][0];   // a new count starts from its first form, using every letter
      storeForm(); paintCfg();
    });
    $('ls-form-fill').addEventListener('click', fillFromPiece);
    $('ls-form-plays').addEventListener('click', onChipClick);
    $('ls-cb').addEventListener('click', onCBClick);
    $('ls-cb-hear').addEventListener('click', hearCB);
    $('ls-cb-cancel').addEventListener('click', () => $('ls-cb').close());
    $('ls-cb-ok').addEventListener('click', () => { $('ls-cb').close(); if (cb.onSave) cb.onSave(cbChord()); });
    $('ls-cb-del').addEventListener('click', () => { $('ls-cb').close(); if (cb.onDelete) cb.onDelete(); });
    $('ls-form-plays').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-fback]'); if (!b) return;
      const L = b.dataset.fback; formOpt.chords = Object.assign({}, formOpt.chords); delete formOpt.chords[L]; storeForm();
      $('ls-form-plays').dataset.n = ''; paintForm();
    });
    $('ls-form-presets').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-fo]'); if (!b) return; formOpt.order = b.dataset.fo; storeForm(); paintCfg(); });
    $('ls-form-order').addEventListener('input', () => {
      const ok = 'ABCD'.slice(0, formOpt.n | 0), el = $('ls-form-order');
      const v = el.value.toUpperCase().split('').filter((c) => ok.includes(c)).join('');
      if (v !== el.value) el.value = v;
      formOpt.order = v; storeForm(); paintCfg();
    });
    $('ls-form-order').addEventListener('blur', () => paintForm());
    $('ls-form-plays').addEventListener('input', (ev) => {
      const t = ev.target; if (!t.dataset) return;
      const q = (sel) => $('ls-form-plays').querySelector(sel);
      if (t.dataset.fc) {
        const L = t.dataset.fc;
        formOpt.chords = Object.assign({}, formOpt.chords, { [L]: t.value });
        if (!t.value.trim()) delete formOpt.chords[L];   // emptied: Generate writes it again
        storeForm();
        t.classList.toggle('mirror', !t.value.trim());
        const h = q('[data-fch="' + L + '"]'); if (h) h.textContent = t.value.trim() ? changesReadback(t.value) : 'Generate writes these changes';
      }
    });
    // Progression ▾: the chosen one becomes that section's chords — yours, used as written
    $('ls-form-plays').addEventListener('change', (ev) => {
      const t = ev.target; if (!t.dataset || !t.dataset.fp || !t.value) return;
      const L = t.dataset.fp, was = (formOpt.chords || {})[L], name = t.options[t.selectedIndex].text;
      formOpt.chords = Object.assign({}, formOpt.chords, { [L]: t.value }); storeForm();
      $('ls-form-plays').dataset.n = ''; paintCfg();
      toast(L + ' is now ' + name + ' — Generate plays it in the piece’s key', 'Undo', () => {
        formOpt.chords = Object.assign({}, formOpt.chords); if (was == null) delete formOpt.chords[L]; else formOpt.chords[L] = was;
        storeForm(); $('ls-form-plays').dataset.n = ''; paintCfg();
      });
    });
    $('ls-form-plays').addEventListener('change', (ev) => { const t = ev.target; if (!t.dataset.fl) return; formOpt.plays = Object.assign({}, formOpt.plays, { [t.dataset.fl]: +t.value }); storeForm(); paintCfg(); });
    paintCfg();
    $('ls-sync').addEventListener('click', onSyncTap);
    $('ls-sync-off').addEventListener('click', onSyncOff);
    paintSync();
    if (syncSt.on) setTimeout(() => runSync(false), 1500);   // after the engine settles
    document.addEventListener('visibilitychange', () => { if (!document.hidden && syncSt.on && Date.now() - syncSt.at > 60000) runSync(false); });
    $('ls-keep-prog').addEventListener('click', () => toggleKeep('prog'));
    $('ls-keep-layers').addEventListener('click', () => toggleKeep('layers'));
    $('ls-loop').addEventListener('click', onLoop);
    $('ls-save').addEventListener('click', () => { dlgMode = 'save'; onSave(); });
    $('ls-autosave').addEventListener('change', () => setAutosave($('ls-autosave').checked));
    // ✎ rename
    $('ls-name').addEventListener('click', (ev) => { if (ev.target.closest('.name-edit')) onRename(); });
    $('ls-bank').addEventListener('click', onBankClick);
    $('ls-layers').addEventListener('click', onLayerClick);
    $('ls-tempo').addEventListener('input', () => { $('ls-tempo-val').textContent = $('ls-tempo').value + ' bpm'; });
    $('ls-tempo').addEventListener('change', () => applyTempo(+$('ls-tempo').value));
    $('ls-seq').addEventListener('click', onSeqClick);
    $('ls-seq').addEventListener('change', onSeqChange);
    $('ls-comp-make').addEventListener('click', onMakeComposite);
    $('ls-comp-snap').addEventListener('click', (ev) => { if (!ev.target.closest('button[data-a="snap"]')) return; draft.snap = isLive(draft); storeDraft(); paintComp(); });
    $('ls-inspect').addEventListener('click', () => { if (cur && cur.comp) openTree(cur.name, cur.comp); });
    $('ls-tree-close').addEventListener('click', () => $('ls-tree').close());
    $('ls-tree').addEventListener('click', (ev) => { if (ev.target === $('ls-tree')) $('ls-tree').close(); });   // tap outside closes
    // Clear empties the sequence and ends an edit; it keeps the Snapshots choice
    $('ls-comp-clear').addEventListener('click', () => { draft = { parts: [], seq: [], snap: draft.snap }; storeDraft(); paintComp(); paintBank(); });
    $('ls-comp-edit').addEventListener('click', () => editCurrent(false));
    $('ls-comp-update').addEventListener('click', onUpdateComposite);
    document.querySelectorAll('.sec-tog[data-sec-body]').forEach((b) => {
      const id = b.dataset.secBody;
      setSecOpen(id, !!secOpenSt[id]);
      b.addEventListener('click', () => setSecOpen(id, $(id).hidden));
    });
    $('ls-comp').addEventListener('toggle', () => { try { localStorage.setItem('lessen.compOpen', compOpen() ? '1' : '0'); } catch (e) {} paintBank(); });
    try { if (localStorage.getItem('lessen.compOpen') === '1') $('ls-comp').open = true; } catch (e) {}
    $('ls-ed-mute').addEventListener('click', onMute);
    $('ls-ed-solo').addEventListener('click', onSolo);
    $('ls-ed-del').addEventListener('click', () => removeLayer(selLayer()));
    $('ls-ed-keep').addEventListener('click', onKeepLayer);
    $('ls-lbank-close').addEventListener('click', () => $('ls-lbank').close());
    $('ls-addl-close').addEventListener('click', () => $('ls-addl').close());
    $('ls-addl-list').addEventListener('click', (ev) => {
      const sv = ev.target.closest('button[data-lbadd]');
      if (sv && !sv.disabled) { const e = lbank.find((x) => x.id === sv.dataset.lbadd); $('ls-addl').close(); if (e) addSavedLayer(e); return; }
      if (ev.target.closest('button[data-lbmanage]')) { $('ls-addl').close(); openLayerBank(); return; }
      const b = ev.target.closest('button[data-kind]'); if (!b || b.disabled) return; $('ls-addl').close(); addRandomLayer(b.dataset.kind || null);
    });
    $('ls-lbank-list').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-lba]'), row = b && b.closest('[data-lb]'); if (!row) return;
      const e = lbank.find((x) => x.id === row.dataset.lb); if (!e) return;
      if (b.dataset.lba === 'add') { addSavedLayer(e); return; }
      const at = lbank.indexOf(e); lbank.splice(at, 1); storeLbank(); paintLayerBank(); paintLayers();
      toast('Deleted “' + e.name + '”', 'Undo', () => { lbank.splice(Math.min(at, lbank.length), 0, e); storeLbank(); paintLayerBank(); paintLayers(); });
    });
    $('ls-ed-chg').addEventListener('click', onChgClick);
    // each Advanced section starts COLLAPSED and remembers being opened (`lessen.secs`) —
    // through closing the Advanced tab and reloading — until it is collapsed again
    let secState = {};
    try { secState = JSON.parse(localStorage.getItem('lessen.secs') || '{}') || {}; } catch (e) {}
    document.querySelectorAll('.advsec').forEach((d) => {
      const k = d.dataset.sec;
      d.open = !!secState[k];
      d.addEventListener('toggle', () => { secState[k] = d.open; try { localStorage.setItem('lessen.secs', JSON.stringify(secState)); } catch (e) {} });
    });
    $('ls-ed-rest').addEventListener('input', () => { $('ls-ed-rest-val').textContent = $('ls-ed-rest').value + '%'; });
    $('ls-ed-rest').addEventListener('change', () => { const v = +$('ls-ed-rest').value; fluxEdit((L) => { L.restProb = v; }); });
    // Mix & master
    $('ls-oct').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-oct]'); if (b) shiftOctave(+b.dataset.oct, selLayer()); });
    $('ls-m-char').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-mc]'); if (!b) return;
      const C = MASTER_CHAR[b.dataset.mc];
      editFx({ char: b.dataset.mc, warmth: C.warmth, drive: C.drive, vinyl: C.vinyl, glue: C.glue });
    });
    ['warmth', 'drive', 'vinyl', 'glue', 'shimmer'].forEach((k) => {
      const el = $('ls-m-' + k);
      el.addEventListener('input', () => {
        if (!cur || cur.comp) return;
        const v = +el.value, fx = Object.assign(fxOf(cur.meta), { [k]: v });
        if (k !== 'shimmer') { const C = MASTER_CHAR[fx.char]; if (C && C[k] !== v) fx.char = 'custom'; }
        cur.meta.fx = fx; applyFx(fx);   // heard as it moves
        $('ls-m-' + k + '-val').textContent = String(v);
      });
      el.addEventListener('change', () => { keepSaved(); paintMaster(); });
    });
    $('ls-m-pump').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-mp]'); if (b) editFx({ pump: b.dataset.mp }, true); });
    $('ls-m-int').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-mi]'); if (b) editFx({ intensity: b.dataset.mi }); });
    $('ls-m-mono').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-mm]'); if (b) editFx({ mono: b.dataset.mm === 'mono' }); });
    // ── the Variation tab
    $('ls-var-mx').addEventListener('click', (ev) => { const b = ev.target.closest('[data-vl]'); if (!b || !cur) return; selId = b.dataset.vl; paintLayers(); });
    $('ls-var-rf').addEventListener('input', () => { const v = +$('ls-var-rf').value; $('ls-var-rf-val').textContent = v ? v + '%' : 'Off'; });
    $('ls-var-rf').addEventListener('change', () => {
      const L = selLayer(); if (!L || !cur) return;
      const v = +$('ls-var-rf').value;
      cur.meta.rflux = Object.assign({}, cur.meta.rflux, { [L.id]: v }); if (!v) delete cur.meta.rflux[L.id];
      if (!v) eachLiveLayer(L.id, (x) => { x.part.rhythm = clone(L.part.rhythm); });   // off: back to the written rhythm now
      keepSaved(); paintVar();
    });
    $('ls-var-on').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-von]'); if (b) setVarOff(b.dataset.von === 'off'); });
    $('ls-rp-say').addEventListener('change', onRpSay);
    $('ls-rp-hint').addEventListener('click', (ev) => { if (ev.target.closest('#ls-rp-follow')) rpFollow(); });
    $('ls-rp-macro').addEventListener('input', () => { const v = +$('ls-rp-macro').value; $('ls-rp-macro-val').textContent = v < 35 ? 'Familiar' : v > 65 ? 'Restless' : 'Balanced'; });
    $('ls-rp-macro').addEventListener('change', () => setRestless(+$('ls-rp-macro').value));
    $('ls-var-dev').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-vd]'); const L = selLayer(); if (b && L) setDevelop(L, b.dataset.vd === 'on'); });
    $('ls-var-in').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-sl]'), L = selLayer(); if (!b || !L || !cur) return;
      const letters = formLetters(), x = b.dataset.sl;
      let s2 = secsOf(L) || letters.join('');
      s2 = s2.includes(x) ? s2.replace(x, '') : letters.filter((y) => y === x || s2.includes(y)).join('');
      if (!s2) { toast('A layer has to play in at least one section'); return; }
      cur.meta.secs = Object.assign({}, cur.meta.secs, { [L.id]: s2 }); if (s2.length === letters.length) delete cur.meta.secs[L.id];
      brk.barAt = null;   // re-decide at the next bar line
      keepSaved(); paintVar();
    });
    $('ls-var-fills').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-vf]'); if (b && !b.disabled && b.dataset.vf !== varOf().fills) setFills(b.dataset.vf); });
    $('ls-var-secs').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-vs]'); if (b && !b.disabled && (b.dataset.vs === 'vary') !== varOf().sections) setSections(b.dataset.vs === 'vary'); });
    $('ls-ed-st').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-st]'), L = selLayer(); if (!b || !L) return;
      const m = b.dataset.st; if ((L.panMode === 'pan' ? 'pan' : 'spread') === m) return;
      const v = +L.space || 0;
      applyField(L, 'panMode', m);
      applyField(L, 'space', m === 'pan' ? 0 : Math.max(Math.abs(v), 40));   // into Spread: as wide as it was off-centre, at least 40
      keepSaved(); paintEditor();
    });
    $('ls-ed-pos').addEventListener('input', () => {
      const L = selLayer(); if (!L) return;
      const v = +$('ls-ed-pos').value;
      applyField(L, 'space', v);   // heard as it moves — a pan is a gain change, not a rebuild
      $('ls-ed-pos-val').textContent = L.panMode === 'pan' ? posLabel(v) : v + '%';
    });
    $('ls-ed-pos').addEventListener('change', () => { keepSaved(); paintEditor(); });
    $('ls-steer-all').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-ax]'); if (b) steer(b.dataset.ax, +b.dataset.d, null); });
    $('ls-steer-lay').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-ax]'), L = selLayer(); if (b && L) steer(b.dataset.ax, +b.dataset.d, L); });
    document.querySelectorAll('.mod-d, .mod-r').forEach((sl) => {
      const t = sl.dataset.mod, rate = sl.classList.contains('mod-r');
      sl.addEventListener('input', () => { const v = +sl.value, L = selLayer(); sl.parentNode.querySelector('.val').textContent = rate ? (L ? modRateLabel(L, v) : v) : (v ? String(v) : 'Off'); });
      sl.addEventListener('change', () => {
        const v = +sl.value;
        modEdit((m) => {
          const was = m[t];
          m[t] = Object.assign({}, MOD_DEF[t], was, { [rate ? 'rate' : 'depth']: v });
          // switched on for the first time: a musical speed, not the engine's very slow default
          if (!rate && v > 0 && !(was && (was.depth | 0) > 0) && (!was || (was.rate | 0) === MOD_DEF[t].rate)) m[t].rate = MOD_START[t];
        });
      });
    });
    document.querySelectorAll('.mod-sh').forEach((g) => g.addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-msh]'); if (!b) return; const t = g.dataset.mod;
      modEdit((m) => { m[t] = Object.assign({}, MOD_DEF[t], m[t], { shape: b.dataset.msh }); });
    }));
    $('ls-mod-sync').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-msy]'); if (b) modEdit((m) => { m.sync = b.dataset.msy; }); });
    $('ls-env').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-env]'); if (!b) return;
      const sh = ENV_SHAPES.find((x) => x[0] === b.dataset.env); if (!sh) return;
      fluxEdit((x) => { Object.assign(x.instrument, sh[2]); });
    });
    document.querySelectorAll('.env-sl').forEach((sl) => {
      const k = sl.dataset.env;
      sl.addEventListener('input', () => { const v = envVal(k, +sl.value); sl.parentNode.querySelector('.val').textContent = k === 'sustain' ? v + '%' : msLabel(v); });
      sl.addEventListener('change', () => { const v = envVal(k, +sl.value); fluxEdit((x) => { x.instrument[k] = v; }); });
    });
    [['ls-ph-space', 'breath'], ['ls-ph-burst', 'flourish'], ['ls-ph-bsize', 'flourish'], ['ls-ph-gest', 'phrasing']].forEach(([id, grp]) => {
      $(id).addEventListener('input', () => { const v = +$(id).value; $(id + '-val').textContent = v || id === 'ls-ph-bsize' ? String(v) : 'Off'; });
      $(id).addEventListener('change', () => {
        const v = +$(id).value;
        fluxEdit((x) => {
          if (grp === 'phrasing') { if (v > 0) x.phrasing = v; else delete x.phrasing; return; }
          x[grp] = Object.assign(grp === 'breath' ? { len: 'bar', where: '', pair: '' } : { wild: 50, where: '', walk: 1 }, x[grp]);
          if (id === 'ls-ph-bsize') x.flourish.wild = v; else x[grp].amount = v;
        });
      });
    });
    $('ls-ph-slen').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-phl]'); if (b && !b.disabled) fluxEdit((x) => { x.breath = Object.assign({ amount: 0, where: '', pair: '' }, x.breath, { len: b.dataset.phl }); }); });
    $('ls-hands').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-hands]'), L = selLayer(); if (!b || !L || !cur) return;
      const id = b.dataset.hands;
      cur.meta.handsAlt = Object.assign({}, cur.meta.handsAlt);
      if (id === 'alt') { cur.meta.handsAlt[L.id] = cur.meta.handsAlt[L.id] || 4; fluxEdit((x) => writeHands(x, 'over')); }
      else { delete cur.meta.handsAlt[L.id]; fluxEdit((x) => writeHands(x, id)); }
      resetSwaps();   // re-decide at the next bar line
    });
    $('ls-hands-every').addEventListener('change', () => {
      const L = selLayer(); if (!L || !cur) return; const v = $('ls-hands-every').value;
      cur.meta.handsAlt = Object.assign({}, cur.meta.handsAlt, { [L.id]: v === 'sec' ? 'sec' : +v }); resetSwaps(); keepSaved(); paintEditor();
    });
    $('ls-vc').addEventListener('input', () => { $('ls-vc-val').textContent = String(3 + Math.round(+$('ls-vc').value / 25)); });
    $('ls-vc').addEventListener('change', () => { const v = +$('ls-vc').value; fluxEdit((x) => writeVc(x, v)); });
    $('ls-vv').addEventListener('input', () => { const v = +$('ls-vv').value; $('ls-vv-val').textContent = v ? String(v) : 'Off'; });
    $('ls-vv').addEventListener('change', () => {
      const L = selLayer(); if (!L || !cur) return; const v = +$('ls-vv').value;
      cur.meta.vvar = Object.assign({}, cur.meta.vvar, { [L.id]: v }); if (!v) delete cur.meta.vvar[L.id];
      fluxEdit((x) => writeVvar(x, v));
    });
    $('ls-st').addEventListener('input', () => { $('ls-st-val').textContent = stLabel(+$('ls-st').value); });
    $('ls-st').addEventListener('change', () => { const L = selLayer(); if (!L) return; const v = +$('ls-st').value, d = strumDirOf(L); fluxEdit((x) => writeStrum(x, v, d)); });
    $('ls-sl').addEventListener('input', () => { const v = +$('ls-sl').value; $('ls-sl-val').textContent = v ? String(v) : 'Even'; });
    $('ls-sl').addEventListener('change', () => { const v = +$('ls-sl').value; fluxEdit((x) => { if (v > 0) x.strumLoose = v; else delete x.strumLoose; }); });
    $('ls-sd').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-sd]'), L = selLayer(); if (!b || !L || b.disabled) return; const v = L.strum | 0; fluxEdit((x) => writeStrum(x, v, b.dataset.sd)); });
    $('ls-ed-poly').addEventListener('change', () => { const L = selLayer(); if (L && cur) setPoly(L, $('ls-ed-poly').value); });
    $('ls-ed-rep').addEventListener('input', () => {
      const v = +$('ls-ed-rep').value, b = repBars(v, cur.cfg);
      $('ls-ed-rep-val').textContent = String(v);
      $('ls-ed-rep-hint').textContent = b >= cycleOf(cur.cfg) ? 'keeps changing for the whole ' + cycleOf(cur.cfg) + '-bar cycle before anything repeats' : 'repeats a ' + b + '-bar figure';
    });
    $('ls-ed-rep').addEventListener('change', () => {
      const L = selLayer(); if (!L || !cur) return;
      const v = +$('ls-ed-rep').value;
      cur.meta.rep = Object.assign({}, cur.meta.rep, { [L.id]: v });
      fluxEdit((x) => writeRep(x, v, cur.cfg));
    });
    $('ls-hits-grid').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-hit]'), L = selLayer(); if (!b || !L || !isComp(L)) return;
      const cells = L.part.rhythm.cells.slice(), i = +b.dataset.hit;
      cells[i] = cells[i] ? 0 : 1;
      if (!cells.some(Boolean)) { toast('A comp needs at least one hit'); return; }
      b.classList.toggle('on', !!cells[i]);
      fluxEdit((x) => { x.part.rhythm = Object.assign({}, x.part.rhythm, { cells: cells.slice() }); });
    });
    $('ls-hits-acts').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-comp]'), L = selLayer(); if (!b || !L) return;
      fluxEdit((x) => writeChordComp(x, b.dataset.comp));
    });
    $('ls-beat-grid').addEventListener('click', (ev) => {
      const nm = ev.target.closest('button[data-lsel]');
      if (nm) { laneSel = +nm.dataset.lsel; const L0 = selLayer(); if (L0) paintBeatGrid(L0); return; }
      const b = ev.target.closest('button[data-ln]'), L = selLayer(); if (!b || !L || !isKit(L)) return;
      const li = +b.dataset.ln, si = +b.dataset.st, rows = kitCells(L);
      rows[li][si] = rows[li][si] ? 0 : 1;
      b.classList.toggle('on', !!rows[li][si]); b.setAttribute('aria-pressed', String(!!rows[li][si]));   // seen at once
      fluxEdit((x) => writeKitCells(x, rows));   // the same grid onto the piece and the sounding copy
    });
    $('ls-beat-gh').addEventListener('input', () => { const v = +$('ls-beat-gh').value; $('ls-beat-gh-val').textContent = v ? v + '%' : 'Off'; });
    $('ls-beat-gh').addEventListener('change', () => { const v = +$('ls-beat-gh').value; fluxEdit((x) => { if (v > 0) x.ghosts = v; else delete x.ghosts; }); });
    $('ls-lane-fx').addEventListener('input', (ev) => {
      const t = ev.target; if (!t.dataset || !t.dataset.lf) return;
      t.parentNode.querySelector('.val').textContent = t.dataset.lf === 'sd' ? msLabel(+t.value) : lfFace(t.dataset.lf, +t.value);
    });
    $('ls-lane-fx').addEventListener('change', (ev) => {
      const t = ev.target, L = selLayer(); if (!t.dataset || !t.dataset.lf || !L || !isKit(L)) return;
      const k = t.dataset.lf, v = +t.value, li = laneSel;
      if (k === 'sd') { fluxEdit((x) => { const vo = synthVoice(x, li); if (vo) { x.synthKit = Object.assign({}, x.synthKit, { voices: x.synthKit.voices.map((o, i) => (i === li ? Object.assign({}, o, { decay: v }) : o)) }); } }); try { if (typeof _ambSyncSynthKit === 'function') _ambSyncSynthKit(E); } catch (e) {} return; }
      fluxEdit((x) => writeLaneFx(x, li, { [k]: v }));
    });
    $('ls-lane-mute').addEventListener('click', () => { const L = selLayer(); if (!L || !isKit(L)) return; const li = laneSel, on = !laneFxOf(L, li).m; fluxEdit((x) => writeLaneFx(x, li, { m: on ? 1 : null })); });
    $('ls-lane-solo').addEventListener('click', () => { const L = selLayer(); if (!L || !isKit(L)) return; const li = laneSel, on = !laneFxOf(L, li).s; fluxEdit((x) => writeLaneFx(x, li, { s: on ? 1 : null })); });
    $('ls-lane-kit').addEventListener('change', () => { const L = selLayer(); if (L && isKit(L)) setLaneKit(L, laneSel, $('ls-lane-kit').value); });
    $('ls-lane-snd').addEventListener('click', () => { const L = selLayer(); if (L && isKit(L)) laneNewSound(L, laneSel); });
    $('ls-lane-pat').addEventListener('click', () => { const L = selLayer(); if (L && isKit(L)) laneNewPattern(L, laneSel); });
    $('ls-lane-clr').addEventListener('click', () => {
      const L = selLayer(); if (!L || !isKit(L)) return;
      const was = kitCells(L), rows = was.map((r) => r.slice()); rows[laneSel] = new Array(16).fill(0);
      fluxEdit((x) => writeKitCells(x, rows));
      toast(KIT_LANES[laneSel] + ' cleared', 'Undo', () => { const L2 = selLayer(); if (L2 && L2.id === L.id) fluxEdit((x) => writeKitCells(x, was)); });
    });
    $('ls-beat-roll').addEventListener('click', () => { const L = selLayer(); if (!L || !isKit(L)) return; const rows = newBeatRows(); fluxEdit((x) => writeKitCells(x, rows)); });
    $('ls-beat-clear').addEventListener('click', () => {
      const L = selLayer(); if (!L || !isKit(L)) return;
      const was = kitCells(L), rows = KIT_LANES.map(() => new Array(16).fill(0));
      fluxEdit((x) => writeKitCells(x, rows));
      toast('Beat cleared', 'Undo', () => { const L2 = selLayer(); if (L2 && L2.id === L.id) fluxEdit((x) => writeKitCells(x, was)); });
    });
    $('ls-ed-fig').addEventListener('change', () => { const id = $('ls-ed-fig').value; if (id) fluxEdit((L) => applyBassFigure(L, id, 2)); });
    $('ls-ed-dyn').addEventListener('input', () => { const v = +$('ls-ed-dyn').value; $('ls-ed-dyn-val').textContent = v ? String(v) : 'Even'; });
    $('ls-ed-dyn').addEventListener('change', () => {
      const v = +$('ls-ed-dyn').value, sel = selLayer(); if (!sel || !cur) return;
      cur.meta.dyn = Object.assign({}, cur.meta.dyn, { [sel.id]: v });
      fluxEdit((L) => writeDyn(L, v));
    });
    $('ls-ed-brk').addEventListener('input', () => { const v = +$('ls-ed-brk').value; $('ls-ed-brk-val').textContent = v ? v + '%' : 'Off'; });
    $('ls-ed-brk').addEventListener('change', () => writeBreak(+$('ls-ed-brk').value, selLayer()));
    $('ls-prog-mode').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-impv]'); if (b) onImprov({ on: b.dataset.impv === 'improv' }); });
    $('ls-prog-vary').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-impv]'); if (b && !b.disabled) onImprov({ vary: b.dataset.impv === 'vary' }); });
    $('ls-ed-grid').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-grid]'); if (!b) return;
      fluxEdit((L) => { if (shapeOk(L)) writeGrid(L, +b.dataset.grid); });
    });
    $('ls-ed-busy').addEventListener('input', () => { $('ls-ed-busy-val').textContent = $('ls-ed-busy').value + '%'; });
    $('ls-ed-busy').addEventListener('change', () => { const v = +$('ls-ed-busy').value; fluxEdit((L) => { if (shapeOk(L)) writeBusy(L, v); }); });
    $('ls-ed-pat').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-pat]'); if (!b) return;
      const sel = selLayer(); if (!sel || !shapeOk(sel)) return;
      // one draw for both copies, so the piece and the sounding copy agree
      const how = b.dataset.pat === 'new' ? (() => { const t = clone(sel); writePattern(t, 'new'); return 'rot:' + t.part.rhythm.rotate; })() : b.dataset.pat;
      fluxEdit((L) => { if (!shapeOk(L)) return; if (how.indexOf('rot:') === 0) { asEuclid(L).rotate = +how.slice(4); } else writePattern(L, how); });
    });
    $('ls-ed-len').addEventListener('input', () => { $('ls-ed-len-val').textContent = $('ls-ed-len').value + '%'; });
    $('ls-ed-len').addEventListener('change', () => { const v = +$('ls-ed-len').value; fluxEdit((L) => { if (L.part) L.part.shape = Object.assign({}, L.part.shape, { lenRatio: v }); }); });
    $('ls-prog-box').addEventListener('click', onProgClick);
    $('ls-quick').addEventListener('click', onQuick);
    $('ls-restore').addEventListener('click', onRestore);
    // Quick edit sits beside Generate (not in Advanced); open unless closed before
    // QUICK EDIT / ADVANCED — tabs on one row; tapping the open one closes it (`lessen.editTab`)
    try { editTab = localStorage.getItem('lessen.editTab') || ''; } catch (e) {}
    if (editTab === 'adv') editTab = 'layers';   // Advanced is part of Edit now (2026-12-27)
    document.querySelector('.edit-tabs[aria-label="Edit"]').addEventListener('click', (ev) => {   // the main row (Config has its own)
      const b = ev.target.closest('button[data-tab]'); if (!b || b.disabled) return;
      editTab = editTab === b.dataset.tab ? '' : b.dataset.tab;
      try { localStorage.setItem('lessen.editTab', editTab); } catch (e) {}
      paintTabs();
    });
    $('ls-space-type').addEventListener('change', () => applySpace({ type: $('ls-space-type').value }));
    $('ls-space-size').addEventListener('input', () => { $('ls-space-size-val').textContent = $('ls-space-size').value; });
    $('ls-space-tone').addEventListener('input', () => { $('ls-space-tone-val').textContent = $('ls-space-tone').value; });
    $('ls-space-size').addEventListener('change', () => applySpace({ size: +$('ls-space-size').value }));
    $('ls-space-tone').addEventListener('change', () => applySpace({ damp: +$('ls-space-tone').value }));
    try { const n = localStorage.getItem('lessen.chordsN'); if (n) $('ls-prog-n').value = n; } catch (e) {}
    $('ls-prog-n').addEventListener('change', () => { try { localStorage.setItem('lessen.chordsN', $('ls-prog-n').value); } catch (e) {} });
    $('ls-prog-chord').addEventListener('change', () => {
      const v = $('ls-prog-chord').value; if (v === 'cur' || !cur || !cur.cfg) return;
      const c = chordChoices(cur.cfg)[+v], chords = secChords().slice();
      chords[selChord] = Object.assign({ root: c.root, intervals: c.intervals.slice() }, chords[selChord].bars > 0 ? { bars: chords[selChord].bars } : {}); commitSec(chords);
    });
    $('ls-sec-tabs').addEventListener('click', onSecTab);
    ['click', 'input', 'change'].forEach((t) => $('ls-auto-list').addEventListener(t, onAutoList));
    $('ls-auto-add').addEventListener('click', addAutomation);
    $('ls-auto-gen').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-ag]'); if (!b) return;
      try { localStorage.setItem('lessen.autoGen', b.dataset.ag); } catch (e) {}
      paintAuto();
    });
    $('ls-salt-mode').addEventListener('click', (ev) => { const b = ev.target.closest('button[data-salt]'); if (b) setSalt({ mode: b.dataset.salt, amount: (cur && cur.meta.salt && cur.meta.salt.amount) || 50 }); });
    $('ls-salt-amt').addEventListener('input', () => { $('ls-salt-amt-val').textContent = $('ls-salt-amt').value; });
    $('ls-salt-amt').addEventListener('change', () => setSalt({ amount: +$('ls-salt-amt').value }));
    $('ls-cad-feel').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-cf]'); if (!b || !cur || !cur.cfg) return;
      const f = formOf(); const feel = b.dataset.cf === 'roll' ? ((f && f.cad && f.cad[selSec]) || 'scatter') : b.dataset.cf;
      applyCad(feel);
    });
    $('ls-sec-del').addEventListener('click', onSecDel);
    $('ls-sec-order').addEventListener('input', () => {
      const f = formOf(); if (!f) return;
      const el = $('ls-sec-order'), v = el.value.toUpperCase().split('').filter((c) => f.secs[c]).join('');
      if (v !== el.value) el.value = v;
      if (v) { f.order = v; commitForm(); }
    });
    $('ls-sec-order').addEventListener('blur', () => paintProg());
    $('ls-sec-plays').addEventListener('change', () => { const f = formOf(); if (!f) return; f.plays[selSec] = +$('ls-sec-plays').value; commitForm(); });
    $('ls-prog-cad').addEventListener('change', () => { if (cur && cur.cfg) commitSec(withCadence(secChords(), $('ls-prog-cad').value, cur.cfg)); });
    $('ls-prog-bpc').addEventListener('change', () => { if (cur && cur.cfg) commitSec(secChords(), +$('ls-prog-bpc').value); });
    $('ls-prog-len').addEventListener('change', () => {
      if (!cur || !cur.cfg) return;
      const v = +$('ls-prog-len').value, chords = secChords().map((c) => Object.assign({}, c));
      const ff = formOf(); if (ff && ff.cad) delete ff.cad[selSec];
      if (v > 0) chords[selChord].bars = v; else delete chords[selChord].bars;
      // THE SELECTED SECTION, never the whole piece: `applyProg` here replaced every
      // section with this one's chords — the length snapped back (the section was never
      // written) and the bass followed a different progression (2026-12-27)
      if (ff) commitSec(chords); else applyProg(chords);
    });
    const anEdit = () => { const k = +$('ls-an-res').value, bb = +$('ls-an-bri').value / 100; fluxEdit((L) => { L.instrument = Object.assign({}, L.instrument, { tone: analogTone(bb, k) }); }); paintLayers(); };
    $('ls-an-res').addEventListener('input', () => { $('ls-an-res-val').textContent = (+$('ls-an-res').value).toFixed(1); });
    $('ls-an-bri').addEventListener('input', () => { $('ls-an-bri-val').textContent = $('ls-an-bri').value; });
    $('ls-an-res').addEventListener('change', anEdit);
    $('ls-an-bri').addEventListener('change', anEdit);
    const vibEdit = () => { const a = +$('ls-vib-amt').value, r = +$('ls-vib-rate').value; fluxEdit((L) => writeVib(L, a, r)); paintLayers(); };
    $('ls-vib-amt').addEventListener('input', () => { const a = +$('ls-vib-amt').value; $('ls-vib-amt-val').textContent = a ? String(a) : 'Off'; });
    $('ls-vib-rate').addEventListener('input', () => { $('ls-vib-rate-val').textContent = (+$('ls-vib-rate').value).toFixed(1) + ' Hz'; });
    $('ls-vib-amt').addEventListener('change', vibEdit);
    $('ls-vib-rate').addEventListener('change', vibEdit);
    $('ls-ed-tone').addEventListener('change', () => { const v = $('ls-ed-tone').value; fluxEdit((L) => writeInst(L, v)); paintLayers(); });
    $('ls-ed-motion').addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-motion]'); if (!b) return;
      fluxEdit((L) => writeMotion(L, b.dataset.motion, cur && cur.cfg));
    });
    $('ls-ed-rate').addEventListener('change', () => { const n = +$('ls-ed-rate').value; fluxEdit((L) => writeChgField(L, 'ev', n)); });
    $('ls-ed-amt').addEventListener('input', () => { $('ls-ed-amt-val').textContent = $('ls-ed-amt').value + '%'; });
    $('ls-ed-amt').addEventListener('change', () => { const v = +$('ls-ed-amt').value; fluxEdit((L) => writeChgField(L, 'am', v)); });
    $('ls-ed-fx').addEventListener('change', () => { selTab = $('ls-ed-fx').value; paintEditor(); });
    // ◔ → ✓ heard-when: note which control the user is touching, before its handler runs
    ['input', 'change', 'click'].forEach((t) => document.addEventListener(t, hearTouch, true));
    $('ls-ed-body').addEventListener('click', onEditorClick);
    $('ls-ed-body').addEventListener('input', onEditorInput);
    $('ls-ed-body').addEventListener('change', (ev) => { if (ev.target.tagName === 'SELECT') onEditorInput(ev); });
    $('ls-dlg-cancel').addEventListener('click', () => $('ls-dlg').close());
    $('ls-exp-cancel').addEventListener('click', () => $('ls-exp').close());
    $('ls-exp-len').addEventListener('change', paintExport);
    $('ls-exp').addEventListener('click', (ev) => {
      const bi = ev.target.closest('button[data-fin]'), bo = ev.target.closest('button[data-fout]');
      if (!bi && !bo) return;
      if (bi) expPrefs.fin = +bi.dataset.fin; else expPrefs.fout = +bo.dataset.fout;
      try { localStorage.setItem('lessen.exp', JSON.stringify(expPrefs)); } catch (e) {}
      paintExport();
    });
    $('ls-exp-form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const b = expFor, s = expSecs(); $('ls-exp').close();
      if (b && s > 0) exportToDrive(b, s, expPrefs.fin, expPrefs.fout);
    });
    $('ls-dlg-update').addEventListener('click', () => { const v = $('ls-dlg-name').value; $('ls-dlg').close(); commitUpdate(v); });
    $('ls-dlg-form').addEventListener('submit', (ev) => { ev.preventDefault(); const v = $('ls-dlg-name').value; $('ls-dlg').close(); if (dlgMode === 'rename') doRename(v); else if (dlgMode === 'layer') { const L = selLayer(); if (L) saveLayerToBank(L, String(v || '').trim() || L.name); } else commitSave(v); });
    if (window.APP_CONFIG && window.APP_CONFIG.clientId) loadGis().catch(() => {});   // ready before the gesture that needs it
    window.__lessenCur = () => cur;   // read-only peek for probes
    paint();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
